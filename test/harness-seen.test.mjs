// Every harness in the table (harness@1) is one the kit's other checks know: its process, by the five
// that tell an agent from other programs, and its recorded screens, by the pane patterns and by what
// says whether a line may be typed there. And a worker on one whose tokens nothing reads says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HARNESSES } from '../docs/devteam/scripts/lib/harness.mjs';
import { AGENT_PANE_CMD, isAgentArgs } from '../docs/devteam/scripts/lib/recover.mjs';
import { OTHER_AGENTS } from '../docs/devteam/scripts/lib/accounts.mjs';
import { MEMORY_AGENTS } from '../docs/devteam/scripts/lib/hub/memory.mjs';
import { pruneIsAgent } from '../docs/devteam/scripts/lib/machine-prune-findings.mjs';
import { PANE_CODE, PANE_TRUST, PANE_WAITS } from '../docs/devteam/scripts/lib/graph.mjs';
import { PANE_BUSY, paneDraftIn } from '../docs/devteam/scripts/lib/panes.mjs';
import { hasTmux, threadsFixture } from './lib/kit.mjs';
import { agent, box, machine, prompt, shown } from './lib/machine-fixture.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(root, 'test', 'fixtures');
const RECORDED = path.join(FIX, 'harness', 'recorded');

// --- its process -----------------------------------------------------------------------------------
// Each check, asked about the program a harness runs as.
const CHECKS = {
  isAgentArgs: (name) => isAgentArgs([`/opt/agents/bin/${name}`, '--flag']),
  AGENT_PANE_CMD: (name) => AGENT_PANE_CMD.test(name),
  // the agents that aren't Claude Code, by the name their pane shows
  OTHER_AGENTS: (name, harness) => harness === 'claude-code' || Object.hasOwn(OTHER_AGENTS, name),
  MEMORY_AGENTS: (name) => MEMORY_AGENTS.includes(name),
  pruneIsAgent: (name) => pruneIsAgent({ kind: 'other', comm: name, args: [`/opt/agents/bin/${name}`, '--flag'], exe: `/opt/agents/bin/${name}` }),
};
// '<check> does not know <harness> (<its process>)', one for each; an entry whose process isn't known
// is asked about by its program's name
function unknownTo(table) {
  return Object.entries(table).flatMap(([harness, entry]) => {
    const name = entry.process?.name ?? entry.bin;
    return Object.entries(CHECKS).filter(([, knows]) => !knows(name, harness)).map(([check]) => `${check} does not know ${harness} (${name})`);
  });
}
test('every harness in the table is known to each check that looks for an agent', () => {
  assert.deepEqual(unknownTo(HARNESSES), []);
});
test('a harness the checks do not know is named, with each check that misses it', () => {
  const all = Object.keys(CHECKS).map((check) => `${check} does not know newcomer (newcomer-cli)`);
  assert.deepEqual(unknownTo({ ...HARNESSES, newcomer: { bin: 'nc', process: { name: 'newcomer-cli', helpers: [] } } }), all);
  assert.deepEqual(unknownTo({ newcomer: { bin: 'newcomer-cli', process: null } }), all, 'its program stands in for a process not known');
});

// --- its screens -----------------------------------------------------------------------------------
// What a recorded screen shows, by the first word of its file's name.
const SHOWS = { start: 'idle', idle: 'idle', busy: 'busy', question: 'prompt', trust: 'prompt', limit: 'limit' };
// What the patterns say of it, all of it: read as paneWaitingIn (panes.mjs) reads a pane, its last 15
// lines, code left out, and a limit or a trust dialog only when it isn't busy. A change to how it reads
// is made here too.
function readScreen(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(-15);
  const own = lines.filter((l) => !PANE_CODE.test(l));
  const busy = lines.some((l) => PANE_BUSY.test(l));
  const said = new Set(busy ? ['busy'] : []);
  for (const [kind, re] of [...PANE_WAITS, ['prompt', PANE_TRUST]]) if (!(busy && (kind === 'limit' || re === PANE_TRUST)) && own.some((l) => re.test(l))) said.add(kind);
  return [...said].join(' and ') || 'idle';
}
// { '<harness>/<screen>': 'reads as <what>' } for each one misread
function misreadIn(dir) {
  const out = {};
  for (const harness of fs.readdirSync(dir).sort()) for (const file of fs.readdirSync(path.join(dir, harness, 'screens')).sort()) {
    const screen = file.replace(/\.txt$/, ''), shows = SHOWS[screen.split('-')[0]];
    assert.ok(shows, `${harness}/${screen}: its name says none of ${Object.keys(SHOWS).join(', ')}`);
    const read = readScreen(fs.readFileSync(path.join(dir, harness, 'screens', file), 'utf8'));
    if (read !== shows) out[`${harness}/${screen}`] = `reads as ${read}`;
  }
  return out;
}
// The recorded screens the patterns misread today. Each is fixed in a ticket of its own, which takes
// it off this list.
const MISREAD = {};
test('every recorded screen reads as what it shows, but for those listed as misread', () => {
  assert.deepEqual(misreadIn(RECORDED), MISREAD);
});
const screensOf = (harness) => fs.readdirSync(path.join(RECORDED, harness, 'screens')).map((f) => f.replace(/\.txt$/, '')).sort();
const recorded = (harness, screen, dir = 'screens') => fs.readFileSync(path.join(RECORDED, harness, dir, `${screen}.txt`), 'utf8');
test('Claude Code has a recorded screen of every kind, a limit among them', () => {
  assert.deepEqual([...new Set(screensOf('claude-code').map((s) => s.split('-')[0]))].sort(), Object.keys(SHOWS).sort());
});
test('esc to cancel is work, but under a dialog or a limit the kit has seen', () => {
  for (const l of ['✦ Thinking (esc to cancel, 4s)', 'Esc to cancel', 'Enter to select · ↑/↓ to navigate · Esc to cancel', 'press s to skip or esc to cancel']) assert.equal(readScreen(l), 'busy', l);
  // the footers of the two approval prompts say one is up, whatever was asked above them
  for (const l of ['Press enter to confirm or esc to cancel', 'tab to amend · esc to cancel']) assert.equal(readScreen(`Something new is asked here\n${l}`), 'prompt', l);
  assert.equal(readScreen('Continuing automatically at 2:04pm · esc to cancel'), 'idle', 'a wait, which its banner explains');
  assert.equal(readScreen('Would you like to run the following command?'), 'prompt', 'the question by itself');
});
test("a dialog's words in what an agent wrote are no dialog", () => {
  for (const l of ['• It asks "Trust this folder?" at its first start', '• It said: Would you like to run the following command? and waited', '• Its footer is: Press enter to confirm or esc to cancel, as recorded']) assert.notEqual(readScreen(l).includes('prompt'), true, l);
});
const HINT = 'Ask Codex to do anything';
test('what the owner said to Codex, shown over its box, is no question', () => {
  const said = recorded('codex', 'idle').replace(/› Run this exact .*/, '› 1. Yes, and then the tests');
  assert.match(said, /^› 1\. Yes/m);
  assert.equal(readScreen(said.replace(/\n{3,}/g, '\n\n')), 'idle');
});
test('the hint in an empty Codex box is no draft, and what is typed there is one', () => {
  const boxes = screensOf('codex').filter((s) => recorded('codex', s).includes(HINT));
  assert.deepEqual(boxes, ['busy-command', 'busy-starting', 'idle', 'idle-resumed', 'start']);
  for (const s of boxes) assert.equal(paneDraftIn(recorded('codex', s).split('\n')), '', s);
  const typed = (words, mark = '›') => paneDraftIn(recorded('codex', 'idle').replace(`› ${HINT}`, `${mark} ${words}`).split('\n'));
  assert.equal(typed('fix the'), 'fix the');
  assert.equal(typed(`${HINT} now`), `${HINT} now`, 'words that begin like the hint');
  assert.equal(typed(HINT, '❯'), HINT, "the same words in another agent's box");
});
test('what a pane is at, by every row of its box: Codex', { skip: !hasTmux }, async () => {
  const [empty, typed, below] = ['box-empty', 'box-typed', 'box-typed-below'].map((s) => recorded('codex', s, 'colours'));
  const at = async (screen, until, want, why) => {
    const a = agent({ screens: [screen] });
    try { await shown(a.pane, until); assert.equal(machine(['machine', 'pane-state', a.pane]).stdout.trim(), want, why); } finally { a.kill(); }
  };
  await at(empty, 'to view', 'ready', 'its dim hint is not typing');
  await at(typed, 'to view', 'typing', 'words in its box');
  await at(below, '/scratch/work', 'typing', 'words under a blank first row');
  await at(typed.replace('fix the', 'cut at ❯'), 'to view', 'typing', "another agent's mark among them");
  await at(`◦ Working (4s • esc to interrupt)\n${empty}`, 'to view', 'busy');
  await at(`› 1. do this first\n${empty}`, 'to view', 'ready', 'what the owner said, over its box');
  await at(recorded('codex', 'question-approval').trimEnd(), 'esc to cancel', 'dialog', 'its approval prompt');
  await at(recorded('codex', 'trust').trimEnd(), '^c quit', 'dialog', 'its trust dialog');
  // the same rows of Claude Code's box
  await at(box(`${prompt}\n  fix the`), 'status', 'typing', "words under a blank first row of Claude Code's");
  await at(box(`${prompt}\x1b[2ma suggestion on\n  two rows\x1b[0m`), 'status', 'ready', 'a dim suggestion on two rows');
});

// --- its tokens ------------------------------------------------------------------------------------
test('a worker with no tokens read is judged by the harness its last launch names', () => {
  const F = threadsFixture('harness-seen');
  const HOUR = 3600e3;
  const mem = path.join(FIX, 'box-health', 'pool-record');
  const sup = (args, extra = {}) => F.sup(args, { DEVTEAM_MEMINFO: path.join(mem, 'meminfo'), DEVTEAM_CGROUP: path.join(mem, 'no-cgroup'), DEVTEAM_TEST_HARNESS: path.join(FIX, 'harness', 'fake', 'harness.cjs'), NODE_TEST_CONTEXT: 'child-v8', ...extra });
  try {
    sup(['feature', 'add', 'fone', '--json', JSON.stringify({ title: 'F one', goals: [F.goal], stories: [{ id: 'FONE-S1', text: 'it works', release: 'v1.0.0' }] })]);
    const stamp = (d) => d.toISOString().replace(/[-:.Z]/g, '').replace('T', '-');
    // each a worker two hours in, with no usage record; its launches oldest first: a harness's name,
    // or null for an act that names none
    const LAUNCHES = {
      'w-01-fake': ['fake'], 'w-02-codex': ['codex'], 'w-03-claude': ['claude-code'], 'w-04-other': ['other'],
      'w-05-unnamed': [null], 'w-06-moved': ['fake', 'codex'], 'w-07-back': ['codex', null], 'w-08-done': ['fake'],
    };
    let n = 0;
    const act = (id, name, k, role = 'worker') => {
      const d = new Date(Date.now() - 2 * HOUR + 60e3 * k + n++);
      const what = `${k ? 'resumed' : 'made'} ${role} ${id} in fleet:${id}`;
      F.hand('supervisor', { type: 'act', id: `a-${stamp(d)}-supervisor`, class: 'worker-slots', what, refs: [id], ...(name ? { harness: { name, version: '1.0.0', image: null, named: true } } : {}) }, Date.now() - d.getTime());
    };
    const phase = (id, to, ago) => { const d = new Date(Date.now() - ago - n++); F.hand(id, { type: 'phase', id: `h-${stamp(d)}-${id}`, from: null, to }, Date.now() - d.getTime(), `${id}.jsonl`); };
    for (const [id, names] of Object.entries(LAUNCHES)) {
      sup(['ticket', 'add', id, '--json', JSON.stringify({ title: id, feature: 'fone', component: 'web', kind: 'build', size: 'S', risk: 'normal', serves: ['FONE-S1'], depends_on: [], touches: [`src/${id}/**`], done_when: ['its test passes in CI'] })]);
      phase(id, 'build', 2 * HOUR);
      // written newest first: the last launch is told by its time, not its place in the file
      names.map((name, k) => [name, k]).reverse().forEach(([name, k]) => act(id, name, k));
    }
    phase('w-08-done', 'done', HOUR);
    // a planner's launch under the same name is not the worker's
    act('w-03-claude', 'fake', 2, 'planner');
    const settings = (o) => {
      const f = path.join(F.old, 'docs/devteam/project/settings.md');
      const text = fs.readFileSync(f, 'utf8'), block = /```json devteam\s*\n([\s\S]*?)\n```/.exec(text)[1];
      fs.writeFileSync(f, text.replace(block, () => JSON.stringify({ ...JSON.parse(block), ...o }, null, 2)));
      F.g(['commit', '-qam', 'settings'], F.old);
      F.g(['push', '-q', 'origin', 'main'], F.old);
    };
    const reasons = (mode = 'empty') => {
      sup(['metrics'], { POOL_USAGE_MODE: mode });
      const p = JSON.parse(fs.readFileSync(path.join(F.old, 'docs/devteam/run/cache/pool.json'), 'utf8'));
      return Object.fromEntries([...p.workers, ...p.recent].map((w) => [w.name.slice(5), w.tokens.state === 'not-measured' ? w.tokens.reason : w.tokens.state]).sort());
    };
    const command = 'claude --dangerously-skip-permissions';
    // a Claude Code project as it comes, with no usage_command
    settings({ agent_command: command });
    assert.deepEqual(reasons(), { back: 'no-record', claude: 'no-record', codex: 'no-record', done: 'no-reader', fake: 'no-reader', moved: 'no-record', other: 'no-reader', unnamed: 'no-record' });
    // a harness usage_sources leaves out is read by nothing, whether the launch names it or not
    settings({ agent_command: command, usage_sources: [] });
    assert.deepEqual(reasons(), { back: 'no-reader', claude: 'no-reader', codex: 'no-reader', done: 'no-reader', fake: 'no-reader', moved: 'no-reader', other: 'no-reader', unnamed: 'no-reader' });
    // with a usage_command, it alone reads such a harness, and one with no reader: its failure shows
    settings({ agent_command: command, usage_command: `sh ${path.join(mem, 'usage.sh')}`, usage_sources: ['claude-code'] });
    assert.deepEqual(reasons('exit3'), { back: 'no-record', claude: 'no-record', codex: 'command-failed', done: 'command-failed', fake: 'command-failed', moved: 'command-failed', other: 'command-failed', unnamed: 'no-record' });
    const ran = reasons('empty');
    assert.deepEqual([ran.fake, ran.codex], ['no-record', 'no-record']);
  } finally { F.done(); }
});

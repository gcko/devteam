// The 5-hour limit's banner names its window with a hyphen. LIMIT_HIT takes it as it takes the others, and so does each
// reader built on it: the stuck-pane finding, the guards on typing into a pane or closing it, and what a pane is at.
// The real readers run here, on a stand-in tmux that answers with a screen: no real pane is touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kit } from './lib/kit.mjs';
import { kitFns } from './lib/kit-code.mjs';

const RULE = '─'.repeat(60);
const screenOf = (line) => ['⏺ Done with that part.', ...(line ? [line] : []), RULE, '❯ ', RULE, '  ? for shortcuts'];
const PATTERNS = ['PANE_MARK', 'LIMIT_REACHED', 'LIMIT_HIT', 'PANE_WAITS', 'PANE_TRUST', 'PANE_CODE', 'PANE_BUSY'];
const BOX = ['PANE_WORKING', 'PANE_INPUT', 'MENU_OPTION', 'CURSOR_LINE', 'SHELL_PROMPT', 'BOX_ONLY', 'TOP_RULE', 'ANY_RULE', 'ENTER_CONFIRMS', 'LIMIT_OPTION', 'DIALOG_MAX', 'HINT_LINES_MAX', 'unboxed', 'paneQuestionIn', 'inputBoxAt', 'paneDraftIn', 'otherAccountDialog', 'paneAskingIn', 'paneReadyIn'];
const { LIMIT_HIT } = kitFns(kit, ['LIMIT_HIT'], {}, ['PANE_MARK']);
const hit = new RegExp(LIMIT_HIT, 'i');

// each reader, asked about a screen: true when it takes the pane for one stopped at a limit
let screen = [];
const sh = (cmd, args) => (args.includes('capture-pane') ? screen.join('\n') : 's:w');
const pane = { sh, resolvePane: () => ({ target: '%1' }), paneScreen: () => screen };
const { paneWaitingIn, paneWaits } = kitFns(kit, ['paneWaitingIn', 'paneWaits'], { ...pane, tmuxTarget: (w) => w, paneGone: new Map(), paneTails: new Map(), process: { env: {} } }, [...PATTERNS, ...BOX]);
let pressed = 0;
const { resendSupervisorLostEnter } = kitFns(kit, ['resendSupervisorLostEnter'], { ...pane, supervisorTarget: () => '%1', resendLostEnter: () => { pressed += 1; } }, PATTERNS);
const { paneIdleAtPrompt } = kitFns(kit, ['paneIdleAtPrompt'], pane, [...PATTERNS, ...BOX, 'PANE_SHELL', 'PANE_API_ERROR']);
const { paneNotIdle } = kitFns(kit, ['paneNotIdle'], { ...pane, paneKey: () => null, clientActiveOn: () => false }, [...PATTERNS, ...BOX]);
// paneState asks LIMIT_BANNER first, which takes most of these lines by itself: here it takes none, so the answer is PANE_LIMIT_LINE's
const { paneState } = kitFns(kit, ['paneState'], { sh, SHELLS: new Set(), LIMIT_BANNER: /(?!)/ }, [...PATTERNS, 'PANE_LIMIT_LINE', 'PANE_DIALOG', 'AGENT_PANE_CMD', 'plainText']);
const READERS = {
  'the stuck-pane finding': () => { paneWaits.clear(); return paneWaitingIn('w')?.kind === 'limit'; },
  'the lost Enter in the supervisor\'s pane': () => { pressed = 0; resendSupervisorLostEnter(); return pressed === 0; },
  'the look before a pane is closed': () => !paneIdleAtPrompt('%1'),
  'the look before a line is typed': () => paneNotIdle('%1') === 'its pane shows a usage limit or a prompt',
  'what a pane is at': () => paneState('%1', 'claude') === 'limit',
};
const stopped = (read, line) => { screen = screenOf(line); return read(); };

const MARKS = ['', '⎿ ', '  ⎿  ', '∷ ', '■ ', '✖ ', '! '];
const FIVE_HOUR = ["You've", 'You’ve'].flatMap((you) => MARKS.map((m) => `${m}${you} hit your 5-hour limit · resets 3pm`));
const PINNED = [
  "You've hit your limit · resets 3pm",
  "You've hit your weekly limit · resets Nov 12 at 12am (America/New_York)",
  "  ⎿  You've hit your session limit · resets 3pm (UTC)",
  "∷ You've hit your weekly limit · resets Nov 12 at 12am",
  "■ You've hit your usage limit. Try again in 2h 5m.",
  'You have hit your usage limit. Try again later.',
  'You have hit your usage limit · resets 5pm',
];
const MENTIONS = [
  "⏺ You've hit your 5-hour limit · resets 3pm, the banner reads",
  "The pane said You've hit your 5-hour limit · resets 3pm",
  'Once you have hit your 5-hour limit, the run waits.',
  "> You've hit your 5-hour limit · resets 3pm",
  'The 5-hour limit · resets 3pm',
  "You've hit your 5-hour mark, well under the limit.",
];

test('LIMIT_HIT takes the 5-hour banner, with either apostrophe, bare and under each status mark', () => {
  assert.deepEqual(FIVE_HOUR.filter((l) => !hit.test(l.trim())), [], 'banners LIMIT_HIT misses');
});
for (const [name, read] of Object.entries(READERS)) {
  test(`${name}: a pane showing only the 5-hour banner is stopped at a limit`, () => {
    assert.equal(stopped(read, null), false, 'the same pane with no banner is not');
    assert.deepEqual(FIVE_HOUR.filter((l) => !stopped(read, l)), [], 'banners it reads past');
  });
}
test('the banners read before still are, by LIMIT_HIT and by each reader', () => {
  assert.deepEqual(PINNED.filter((l) => !hit.test(l.trim())), [], 'banners LIMIT_HIT no longer takes');
  for (const [name, read] of Object.entries(READERS)) assert.deepEqual(PINNED.filter((l) => !stopped(read, l)), [], `banners read past: ${name}`);
});
test('a line that only mentions the 5-hour limit is no stop, for LIMIT_HIT or any reader', () => {
  assert.deepEqual(MENTIONS.filter((l) => hit.test(l.trim())), [], 'mentions LIMIT_HIT takes');
  for (const [name, read] of Object.entries(READERS)) assert.deepEqual(MENTIONS.filter((l) => stopped(read, l)), [], `mentions taken for a stop: ${name}`);
});

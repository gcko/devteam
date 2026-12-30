// The banner Claude Code shows at its 5-hour limit names the window with a hyphen, and is a limit stop like the others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kit } from './lib/kit.mjs';
import { kitFns } from './lib/kit-code.mjs';

const { limitStop } = kitFns(kit, ['limitStop'], {}, ['PANE_MARK', 'LIMIT_BANNER', 'LIMIT_REACHED', 'LIMIT_HIT', 'PANE_WAITS', 'PANE_TRUST', 'PANE_CODE', 'PANE_BUSY', 'PANE_SHELL', 'LIMIT_MENU', 'INPUT_LINE']);
const RULE = '─'.repeat(60);
const BOX = [RULE, '❯ ', RULE];
const isStop = (line) => limitStop([line, ...BOX]).limit;
const MARKS = ['', '⎿ ', '  ⎿  ', '∷ ', '■ ', '✖ ', '! '];

for (const [name, apostrophe] of [['straight', "'"], ['curly', '’']]) {
  test(`a 5-hour limit banner with a ${name} apostrophe is a limit stop, bare and under each status mark`, () => {
    const lines = MARKS.map((m) => `${m}You${apostrophe}ve hit your 5-hour limit · resets 3pm`);
    assert.deepEqual(lines.filter((l) => !isStop(l)), [], 'banners not read as a limit stop');
  });
}

// The last 15 lines with words on them, whole. Its footer's "esc to cancel" is PANE_BUSY's to read, not this banner's.
test('the banner is a limit stop on the whole screen Claude Code 2.1.358 draws at its 5-hour limit', () => {
  const st = limitStop([
    '  Did not run 1 call',
    '  ⎿  $ touch asked.txt',
    '  ⎿  Interrupted · What should Claude do instead?',
    '❯ please reply',
    '● done',
    '✻ Cogitated for 0s · done 11:04 AM',
    '❯ please limit',
    "  ⎿  You've hit your 5-hour limit · resets 2:04pm (UTC)",
    '∷ Usage limit reached · set to continue automatically at 2:04pm',
    ...BOX,
    '  ⚠ Usage limit reached · limit resets 2:04pm',
    '    Continuing automatically at 2:04pm · esc to cancel',
    '  ⏸ manual mode on · ? for shortcuts · ← for agents',
  ]);
  assert.equal(st.limit, true, 'the recorded screen is a limit stop');
  assert.deepEqual([st.menu, st.draft, st.otherPrompt], [false, false, false], 'no menu, draft or other prompt is seen on it');
});

test('the banners read before still are: no window named, and one named in a word', () => {
  const lines = [
    "You've hit your limit · resets 3pm",
    "You've hit your weekly limit · resets Nov 12 at 12am (America/New_York)",
    "⎿ You've hit your weekly limit · resets Nov 12 at 12am",
    "  ⎿  You've hit your session limit · resets 3pm (UTC)",
  ];
  assert.deepEqual(lines.filter((l) => !isStop(l)), [], 'banners no longer read as a limit stop');
});

test('a line that only mentions the 5-hour limit is no limit stop, nor is a banner the agent went on after', () => {
  const lines = [
    "⏺ You've hit your 5-hour limit · resets 3pm, the banner reads",
    "⏺ The pane said You've hit your 5-hour limit · resets 3pm",
    "  You've hit your 5-hour limit · resets 3pm, the banner read, so I stopped there.",
    "> You've hit your 5-hour limit · resets 3pm",
    "You've hit your 5-hour limit, so the run waits.",
    'The 5-hour limit · resets 3pm',
  ];
  assert.deepEqual(lines.filter(isStop), [], 'mentions read as a limit stop');
  assert.equal(limitStop(["You've hit your 5-hour limit · resets 3pm", '⏺ Carried on after that.', ...BOX]).limit, false, 'the agent went on after the banner');
});

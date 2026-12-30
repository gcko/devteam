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

test('the screen Claude Code 2.1.358 draws at its 5-hour limit is a limit stop, with nothing else in the way', () => {
  const st = limitStop([
    '❯ please limit',
    "  ⎿  You've hit your 5-hour limit · resets 2:04pm (UTC)",
    '     /upgrade to increase your usage limit.',
    '∷ Usage limit reached · set to continue automatically at 2:04pm',
    ...BOX,
  ]);
  assert.equal(st.limit, true, 'the recorded screen is a limit stop');
  assert.deepEqual([st.menu, st.draft, st.otherPrompt, st.busy, st.shells], [false, false, false, false, false], 'no menu, draft, prompt or work seen on it');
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

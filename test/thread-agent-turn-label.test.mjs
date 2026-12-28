// kit-2182: the name under each turn of a thread (tlTurns, views/thread/thread.ts) is its writer's. The thread's own
// agent, which writes as session-t-<thread id>, reads "This thread's agent" and the responder "Responder", as the
// card's state line and typing bubble call them; the owner's, supervisor's, tickets' and planners' names are unchanged.
// tlTurns and who() are cut from their files and run with the types taken off, as test/apps-thread-seam.test.mjs does,
// so a Node that strips no TypeScript types (before 22.13) skips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import module from 'node:module';
import vm from 'node:vm';

const skip = module.stripTypeScriptTypes ? false : 'this Node strips no TypeScript types (22.13+, 23.2+)';
// a top-level declaration: its line, to the next line that starts another
function cut(file, name) {
  const L = fs.readFileSync(new URL(`../apps/dashboard/src/${file}`, import.meta.url), 'utf8').split('\n');
  const i = L.findIndex((l) => new RegExp(`^export (?:function|const) ${name}\\b`).test(l));
  assert.ok(i >= 0, `${file} holds ${name}`);
  let j = i + 1;
  while (j < L.length && !/^[^\s})\]`]/.test(L[j])) j++;
  return module.stripTypeScriptTypes(L.slice(i, j).join('\n').replace(/^export /, ''));
}
const AT = '2026-01-01T00:00:00Z', T = 't-20260101-000000000-owner';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// the words before " · " under a thread's only turn
function label(turn) {
  const ctx = vm.createContext({
    esc, ticketMap: () => new Map([['dash-1-fix', { title: 'Fix <it>' }]]), copyLinkButton: () => '', liveIs: () => false, liveFlashSoon() {}, qaTurn: () => null,
    tlTurnBody: () => '', isFilled: () => false, chipsHtml: () => '', tlRef: () => '', tlAnswersHtml: () => '', when: String, thAgo: () => '3 h', tlTyping: () => '',
  });
  vm.runInContext(`${cut('lib/words-plain.ts', 'who')}\n${cut('views/thread/thread.ts', 'tlTurns')}\n;globalThis.draw = tlTurns;`, ctx);
  const html = ctx.draw({ id: T, turns: [{ id: 'u-1', at: AT, text: 'x', refs: [], files: [], ...turn }] });
  return /<div class="meta">(.*?) · </.exec(html)?.[1];
}
// each case: the turn as threadView gives it (by: owner, or supervisor for every other writer), and its label
const CASES = [
  ["the thread's own agent", { by: 'supervisor', writer: `session-${T}` }, "This thread's agent"],
  ['the responder', { by: 'supervisor', writer: 'responder' }, 'Responder'],
  ['the owner', { by: 'owner', writer: 'owner' }, 'You'],
  ['a named person, on a computer', { by: 'owner', writer: 'owner', person: { name: 'Pat' }, via_label: 'a laptop' }, 'Pat via a laptop'],
  ['the supervisor', { by: 'supervisor', writer: 'supervisor' }, 'Supervisor'],
  ['a turn with no writer', { by: 'supervisor' }, 'Supervisor'],
  ['a turn whose writer is null', { by: 'supervisor', writer: null }, 'Supervisor'],
  ['a turn whose writer is a number', { by: 'supervisor', writer: 7 }, 'Supervisor'],
  ['a ticket', { by: 'supervisor', writer: 'dash-1-fix' }, 'The agent on Fix &lt;it&gt;'],
  ['a ticket the page has no record of', { by: 'supervisor', writer: 'dash-2-gone' }, 'Supervisor'],
  ['a planner', { by: 'supervisor', writer: 'plan-dash' }, 'The planner for dash'],
];
for (const [who, turn, want] of CASES) test(`${who}: ${want}`, { skip }, () => assert.equal(label(turn), want));

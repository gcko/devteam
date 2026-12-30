// kit-1008: the hub's address, its tabs and its history (hub.html 1292-1477: hubFrameRoute, hubTabs,
// hubHistory, hubVisible). Nothing runs at import: bootHub() (boot.ts) calls installRoute() at steps 3-5.
import { hubShellState as hs } from './state';
import { openAt } from '../hub-overview';
import { tlOpen } from '../hub-threads';
import { TERM, byRoot, dom, getTerm, hexAt, keyOf, select, selectOverview, selectSettings, selectTerminal } from './panes';
import { hubOverviewState } from '../hub-overview/state';
import { hubThreadsState } from '../hub-threads/state';
import { projectId } from '../../lib/hub-shell-box';
import { type HubHead, addrState, hubHead, hubMarked, keptHead, pathHead, pathOf, tlHashOf } from '../../lib/hub-shell-head';
import { routeFrom } from '../../lib/hub-shell-frames';
import { bindTabBar, tabBar, tabStep, type ShellRoot } from '@shared/shell/shell';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

/* hubFrameRoute start */
// The hub's half of dashboard-shell@12 §10 (test/contracts/shell.md). The hub's heads are
// #<key>[/<dashboard head>], #overview[?ot=<operator thread id>], #settings and #terminal (hubHead, the lib's);
// on a box whose gateway gives ids, a project's is a path, /<id>[/<dashboard head>] (pathHead, the lib's).
const idOf = (it: Loose) => projectId(it.x, hs.box?.v);
// the page is at a project's path, which only a gateway serves: never so on a laptop
const atProject = () => pathHead(location.pathname) !== null;
// where the page is: its whole address at a project's path, else its hash
export const here = () => (atProject() ? location.pathname + location.search + location.hash : location.hash);
// the project an id names, and only an id: a name may be shaped like one. For a key read from a project's path.
export const hubFindId = (id: string): Loose => [...hs.items.values()].find((o) => idOf(o) === id) ?? null;
// The project a hash's key names: its id or its own key, or else the one listed project of that name (its twin, which
// made both keys hex-suffixed, has gone), or, when none has it, the one that had it. The hub's own views are
// never a project's name here.
export function hubFind(key: string) {
  const all = [...hs.items.values()].sort((a, b) => byRoot(a.x.root, b.x.root));
  const own = hubFindId(key) ?? all.find((o) => keyOf(o) === key);
  if (own || !key || hubOverviewState.HUB_VIEWS.includes(key)) return own ?? null;
  const named = all.filter((o) => !o.goneAt && o.x.name === key);
  const had = named.length ? named : all.filter((o) => !o.goneAt && idOf(o) && Array.isArray(o.x.was) && o.x.was.includes(key));
  return had.length === 1 ? had[0] : null;
}
// a hash that is one of the hub's own views, or names a project, is taken before the path it was typed over
const hashWins = (key: string) => Boolean(key) && (hubOverviewState.HUB_VIEWS.includes(key) || hubFind(key) !== null);
// where the address says to go, and its project, when that is listed
export function hubPlace(): HubHead & { it: Loose } {
  const h = hubHead(location.hash);
  const at = hashWins(h.key) ? null : pathHead(location.pathname + location.search);
  return at ? { ...at, it: hubFindId(at.key) } : { ...h, it: hubFind(h.key) };
}
// Nothing is settled before the hub knows its box and its list, since only the ids' rows can say what a path, or a
// former name, is. The box is known once box.json gave one, or, away from a project's path, once it was asked (a
// laptop has none).
export const boxKnown = () => Boolean(hs.box) || (nav.boxSettled && !atProject());
// the address names something, and nothing on this page can say what yet
export function hubWaits() {
  const { key } = hubHead(location.hash);
  return !hashWins(key) && (Boolean(key) || atProject());
}
// at a project's path, with rows listed and none carrying an id: the box can't give them just now
export function idsLost() {
  const listed = [...hs.items.values()].filter((o) => !o.goneAt);
  return atProject() && listed.length > 0 && !listed.some(idOf);
}
// while the page isn't settled: the project the address names, if it has an id and isn't the one on screen
export function hubLate() {
  const it = !nav.placed && boxKnown() ? hubPlace().it : null;
  return it && idOf(it) && it.x.root !== hs.selected ? it : null;
}
// the address at a project's path still waits, and not for the tab on screen
const hubHeld = () => !nav.placed && atProject() && hubPlace().it?.x.root !== hs.selected;
// the selected project's address: its id, or its key, and its kept head, in place (the frame's own hash change made the entry)
export function hubWrite(it: Loose, mayPush = false) {
  const id = idOf(it);
  const head = keptHead(it.head);
  if (id) return hubAddr(pathOf(id, head), mayPush);
  const key = encodeURIComponent(keyOf(it));
  hubAddr(head ? `#${key}/${head.slice(1)}` : `#${key}`, mayPush);
}
// The address Copy link copies for that project, sent to its frame's origin alone: the hub's own address for
// it, or, on a box: 2 box whose row for it has no id, its own host.
export function hubBase(it: Loose) {
  const f = it.frame;
  const url = hs.urlOf(it.x);
  if (!(f instanceof HTMLIFrameElement) || !url) return;
  const id = idOf(it);
  const base = id ? `${location.origin}/${id}/` : hs.box?.v === 2 ? `${url}#` : `${location.origin}${location.pathname}#${encodeURIComponent(keyOf(it))}/`;
  try { f.contentWindow?.postMessage({ devteam: 'hub-base', base }, new URL(url).origin); } catch {}
  hubVisible(it);
}
// the Overview's address: the operator thread open on it, if one with a name is
export const tlHash = () => tlHashOf(hubThreadsState.TL.open);
/* hubFrameRoute end */

/* hubTabs start */
// The hub's tabs are dashboard-shell@3's tab bar: each is a tab tabBar draws, taken in as nav#tabs's
// own child (nav#tabs keeps its role and label, so there is no tablist inside a tablist), and their one
// tab panel is main#frames. A tab's id in the bar is terminal, overview or p-<its root's 6 hex>: a
// project's key may hold characters an id can't, and tabBar gives such a tab no id.
const HUB_PANEL = 'frames';
export const hubTabId = (root: string) => (root === TERM ? 'terminal' : root === hs.OVERVIEW ? 'overview' : `p-${hexAt(root)}`);
const hubRootOf = (id: string | null | undefined) => (id === 'terminal' ? (getTerm() ? TERM : null) : id === 'overview' ? hs.OVERVIEW : [...hs.items.keys()].find((r) => hubTabId(r) === id) ?? null);
// one tab, as tabBar draws it, with the hub's .tab for its dot, its counts and a gone tab's look
export function hubTab(id: string, label: string, disabled = false) {
  const t = document.createElement('template');
  t.innerHTML = tabBar({ tabs: [{ id, label, disabled }], panel: HUB_PANEL });
  const b = t.content.querySelector('[role="tab"]') as HTMLElement;
  b.classList.add('tab');
  b.setAttribute('aria-selected', 'false');
  b.tabIndex = -1;
  return b;
}
/* hubTabs end */

/* hubHistory start */
// dashboard-shell@3 §10: a tab the owner chooses is a history entry, marked { hub: 1, key }; Back or
// Forward onto a marked entry only selects its tab. Everything else the hub writes (the first entry,
// a hub-route, a hash typed by hand, the step itself) replaces the entry and keeps it marked. A choice
// is what runs inside a click on the hub's page, or the tab bar's keys (hubChoose).
// Each address below is here()'s: the hash, or at a project's path the whole of it.
// hubTyped: a hash typed, pasted or linked: its popstate comes before its hashchange, and a frame's hub-route may land between.
// hubHashWas: the address the page last saw (a popstate onto the same hash has no hashchange to clear hubTyped); set at boot step 5.
// hubPopAt: the address a popstate this page took left: the hashchange that follows it has nothing to do.
// boxSettled: box.json was asked, and answered or failed (boot.ts, askBox).
// placed: a draw read the list with the box known, and a tab is selected: from then on a step decides at once.
export const nav = { hubChoosing: false, hubTyped: null as string | null, hubHashWas: '', hubPopAt: null as string | null, boxSettled: false, placed: false };
export function hubChoose(root: string) {
  // the tab on screen is a choice too while another's address waits: it takes the address
  if (root === hs.selected && !hubHeld()) return;
  nav.hubChoosing = true;
  try { select(root); } finally { nav.hubChoosing = false; }
}
// the address, marked with its key (addrState): a new entry only for a choice that changes it. The hub's own views and
// a project without an id are at /, so from a project's path their hash is written with it.
// Written with History's own methods: Next's App Router patches history.pushState and replaceState to copy its
// router state into every entry (next/dist/client/components/app-router.js), and an entry is the hub's mark alone,
// as hub.html writes it. The popstate listener below keeps Next's off these entries (Next reloads on one it didn't write):
// it is added first, at bubble as hub.html's is, since bootHub runs in an effect of a child of Next's router.
export function hubAddr(to: string, mayPush = false) {
  nav.hubTyped = null;
  const url = to.startsWith('#') && atProject() ? `/${to}` : to;
  const state = addrState(url);
  if (mayPush && nav.hubChoosing && url !== here()) { nav.hubChoosing = false; History.prototype.pushState.call(history, state, '', url); }
  else History.prototype.replaceState.call(history, state, '', url);
  nav.hubHashWas = here();
}
/* hubHistory end */

/* hubVisible start */
// dashboard-shell@3 §10's hub-visible: a project's frame hears true when its tab is selected, false
// when it is left, and where it stands after every hub-base. The value also follows the hub's own
// browser tab: false while that tab is hidden. Sent to the frame's origin alone.
let hubShown: string | null = null;
// the hub's own browser tab is shown
const hubOn = () => document.visibilityState === 'visible';
export function hubVisible(it: Loose, visible = hs.selected === it?.x.root && hubOn()) {
  const f = it?.frame;
  const url = it ? hs.urlOf(it.x) : null;
  if (!(f instanceof HTMLIFrameElement) || !url) return;
  try { f.contentWindow?.postMessage({ devteam: 'hub-visible', visible }, new URL(url).origin); } catch {}
}
export function hubShow(key: string | null) {
  if (key === hubShown) return;
  const was = hs.items.get(hubShown as string);
  hubShown = key;
  if (was) hubVisible(was, false);
  const now = hs.items.get(key as string);
  if (now) hubVisible(now, hubOn());
}
/* hubVisible end */

// boot steps 3 (the hub-route listener and the first hashchange), 4 (hubTabs) and 5 (hubHistory), in hub.html's order
export function installRoute() {
  const { tabsEl, framesEl } = dom;
  // A dashboard's head, from its own frame window on its own origin only, and only a head (the lib's
  // routeFrom: C7-C11). Kept per project; the address follows only the selected one's.
  window.addEventListener('message', (ev) => {
    const it = routeFrom(ev, hs.items.values(), (o: Loose) => (o.frame instanceof HTMLIFrameElement ? o.frame.contentWindow : undefined), (o: Loose) => new URL(String(hs.urlOf(o.x))).origin);
    if (!it) return;
    it.head = (ev.data as { head: string | null }).head;
    // not over a hash typed, pasted or linked whose hashchange hasn't run yet: that hashchange decides; nor over an
    // address that waits for another project
    if (hs.selected === it.x.root && nav.hubTyped !== here() && !hubHeld()) hubWrite(it);
    hubBase(it);
  });
  // An address the hub didn't write (a link, a push, one typed, a step onto an entry with no mark): a project at a
  // head opens it there; an operator thread opens its card. A view already on screen still takes the address over
  // from a project's path.
  const openPlace = () => {
    const { key, head, ot, it } = hubPlace();
    const away = (root: string) => hs.selected !== root || atProject();
    if (key === 'overview') {
      if (away(hs.OVERVIEW)) selectOverview();
      // then the address settles on the thread actually open (an ot naming no listed thread opens nothing)
      if (ot) tlOpen(ot).finally(() => { if (hs.selected === hs.OVERVIEW) hubAddr(tlHash()); });
      return;
    }
    if (key === 'settings') return void (away(hs.SETTINGS) && selectSettings());
    if (key === 'terminal') return void (getTerm() && away(TERM) && selectTerminal());
    if (!it) {
      // A step onto a project's path whose id isn't listed: the Overview, as loading it gives. Before the first list,
      // or while the box or the ids are missing, the address waits: a draw opens it once the id is there (hubLate).
      if (!atProject() || !nav.placed) return;
      if (boxKnown() && !idsLost()) selectOverview();
      else nav.placed = false;
      return;
    }
    if (head) return void openAt(it.x.root, head);
    if (it.x.root !== hs.selected) select(it.x.root);
    else hubWrite(it);
  };
  // Registered before the plain tab switch (boot.ts), which then has nothing left to do for these.
  window.addEventListener('hashchange', () => {
    // never a choice, and nothing to do for a Back or Forward step the popstate below took
    nav.hubChoosing = false;
    nav.hubTyped = null;
    nav.hubHashWas = here();
    if (nav.hubPopAt !== null) { const was = nav.hubPopAt; nav.hubPopAt = null; if (was === here()) return; }
    // typed over a project's path and naming nothing: dropped, or, before the first list, left for the draw to read
    if (atProject() && !hashWins(hubHead(location.hash).key)) return void (nav.placed && hubAddr(location.pathname + location.search));
    openPlace();
  });
  // hubTabs
  tabsEl.classList.add('tabbar');
  framesEl.setAttribute('role', 'tabpanel');
  bindTabBar(tabsEl as ShellRoot, { onSelect: (id) => { const r = hubRootOf(id); if (r !== null) hubChoose(r); } });
  // Arrows, Home and End move from the tab with focus, skipping a disabled one, in the capture phase:
  // the page's older arrow listener on the nav never hears them (it moves from the selection).
  tabsEl.addEventListener('keydown', (e: KeyboardEvent) => {
    const b = (e.target as Loose)?.closest?.('[role="tab"]');
    if (!b || !tabsEl.contains(b)) return;
    const all = [...tabsEl.querySelectorAll('[role="tab"]')] as HTMLElement[];
    const to = tabStep(all.map((x) => ({ id: x.dataset.tab, disabled: x.getAttribute('aria-disabled') === 'true' })), b.dataset.tab, e.key);
    if (to === null || to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const r = hubRootOf(to);
    if (r !== null) hubChoose(r);
    all.find((x) => x.dataset.tab === to)?.focus();
  }, true);
  // hubHistory
  nav.hubHashWas = here();
  window.addEventListener('click', () => { nav.hubChoosing = true; setTimeout(() => { nav.hubChoosing = false; }); }, true);
  window.addEventListener('popstate', (e) => {
    nav.hubChoosing = false;
    // a step before this one whose hashchange never came leaves nothing for the next
    nav.hubPopAt = null;
    const was = nav.hubHashWas;
    nav.hubHashWas = here();
    // Chrome sends no hashchange for a step that changes the path (never so on a laptop): its work is done here
    const moved = was.split('#')[0] !== here().split('#')[0];
    if (!hubMarked(e.state)) {
      if (!moved) { if (here() !== was) nav.hubTyped = here(); return; }
      if (!hubPlace().key) return;
      e.stopImmediatePropagation();
      openPlace();
      nav.hubPopAt = here();
      return;
    }
    // the hub's own entry: the hub's alone to take (Next's listener would reload the page on it)
    e.stopImmediatePropagation();
    let k: string;
    try { k = decodeURIComponent(e.state.key); } catch { return; }
    // at a project's path the mark is its id
    const it = k === 'overview' || k === 'settings' || k === 'terminal' ? null : atProject() ? hubFindId(k) : hubFind(k);
    const root = k === 'overview' ? hs.OVERVIEW : k === 'settings' ? hs.SETTINGS : k === 'terminal' ? (getTerm() ? TERM : null) : it ? it.x.root : null;
    // a tab no longer here: as unmarked (the hashchange opens it as @2 §10 says, or this step, when none comes)
    if (root === null) { if (moved || atProject()) { openPlace(); nav.hubPopAt = here(); } return; }
    const { head } = hubPlace();
    // after a reload a project has no frame or kept head yet: it opens at the entry's head, as @2 says
    if (it && head && (!it.frame || !keptHead(it.head))) openAt(root, head);
    else if (root !== hs.selected) select(root);
    nav.hubPopAt = here();
  });
  // hubVisible's load statement (kit-639), which hub.html runs where that region sits, after hubHistory's:
  // the hub's own tab hidden or shown: the shown frame hears where it stands now
  document.addEventListener('visibilitychange', () => { const it = hs.items.get(hs.selected as string); if (it) hubVisible(it); });
}

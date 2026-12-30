// kit-1010: the hub's Settings, from hub.html 1977-2076, in its order and words: This machine, Your sign-in and
// People (access.ts), Notifications with Send a test, and Serving. The shell's state is hubShellState's, this
// view's own cross-view state hubSettingsState's (kit-1008 ruling 2); calls into other hub views import them
// (kit-1012 removed kit-1008's guard). Nothing runs at the module's top level.
import { pushTestInit } from '../../lib/hub-settings-passkey';
import { hubShellState as hs } from '../hub-shell/state';
import { OA, SEC, oaBusy, oaDrawGrants, oaDrawPeople, oaDrawSignIn, oaFreshNote, oaGroups, oaLoad, oaToast } from './access';
import { boxLine, el } from '../hub-overview';
import { tLine } from '../hub-threads';
import { hubSettingsState } from './state';
import { flash, flashState, toast, unflash } from '@shared/flash/flash';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- nodes with attached fields, and the box's JSON
type Loose = any;

const $ = (id: string): Loose => document.getElementById(id);

// ----- the hub's Settings: only what the hub has, in the project settings' format ---------------
// a row: its name and key, its value at the right (with "yours to change" where only the owner
// changes it), and under it what it does
export function setRow(name: string, key: string, value: Node | string, desc: string, yours = false): HTMLElement[] {
  const row = el('div', 'rowline set-row');
  const t = el('span', 't', name);
  t.append(el('code', 'set-key', key));
  const r = el('span', 'r');
  r.append(value);
  if (yours) r.append(el('span', 'badge amber', 'yours to change'));
  row.append(t, r);
  return [row, el('div', 'set-desc', desc)];
}
let testBtn: Loose = null; // the Test row's button, made once

// kit-2006: a paint leaves in place what didn't change. A node taken out of the page, even to be put straight back,
// loses the press on it: the browser makes no click. So each row is made once and made again only when what it says
// changes (said), and place() moves nothing that is already where it goes.
const kept = new Map<string, { said: string; nodes: HTMLElement[] }>();
function keep(at: string, said: unknown[], make: () => HTMLElement[]): HTMLElement[] {
  const now = JSON.stringify(said);
  const was = kept.get(at);
  if (was?.said === now) return was.nodes;
  const nodes = make();
  kept.set(at, { said: now, nodes });
  return nodes;
}
function place(parent: HTMLElement, nodes: HTMLElement[]): void {
  for (const c of [...parent.children]) if (!nodes.includes(c as HTMLElement)) c.remove();
  let at = parent.firstElementChild;
  for (const n of nodes) { if (n === at) at = at.nextElementSibling; else parent.insertBefore(n, at); }
}

// kit-2006: what a paint can't leave in place: a control made again (a row that changed, or a section of access.ts,
// which redraws itself), or one moved from under the pointer by a part that loaded above it. The browser gives no click
// then, or gives a finger's to whatever is there now. So a press let go where its control stood as it began clicks that
// control: the same node, or the one with its data-k. Never another: not one in a note that says something else now
// (every notice's OK has one data-k), and none once Settings is left.
type Press = { by: 'pointer' | 'key'; el: HTMLElement; k?: string; note?: string | null; stood?: DOMRect; box?: { left: number; right: number; top: number; bottom: number }; lifted?: number };
let press: Press | null = null;
let watching = false;
const noteOf = (el: HTMLElement) => el.closest('.oa-note')?.textContent;
function pressed(page: HTMLElement, p: Press): HTMLElement | null {
  const now = page.contains(p.el) ? p.el : p.k ? page.querySelector<HTMLElement>(`[data-k="${CSS.escape(p.k)}"]`) : null;
  return now && hs.selected === hs.SETTINGS && !now.matches(':disabled') && noteOf(now) === p.note ? now : null;
}
function watchPresses(page: HTMLElement): void {
  if (watching) return;
  watching = true;
  const drop = () => { press = null; };
  const begin = (by: Press['by'], t: EventTarget | null, what: string) => {
    const el = page.contains(t as Node) ? (t as HTMLElement).closest<HTMLElement>(what) : null;
    press = el && { by, el, k: el.dataset.k, note: noteOf(el) };
  };
  const click = (el: HTMLElement | null, e: MouseEvent | KeyboardEvent) => {
    drop();
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey }));
  };
  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return drop();
    begin('pointer', e.target, 'a, button');
    if (!press) return;
    // where it stands, and the point pressed: the browser gives a control a press up to a pixel outside its box
    const r = press.el.getBoundingClientRect();
    press.box = { left: Math.min(r.left, e.clientX), right: Math.max(r.right, e.clientX), top: Math.min(r.top, e.clientY), bottom: Math.max(r.bottom, e.clientY) };
    press.stood = r;
  }, true);
  window.addEventListener('pointerup', (e) => {
    const p = press;
    if (!p?.box) return;
    // let go off it, but for a finger's wobble
    const slack = e.pointerType === 'touch' ? 8 : 0;
    if (e.clientX < p.box.left - slack || e.clientX > p.box.right + slack || e.clientY < p.box.top - slack || e.clientY > p.box.bottom + slack) return drop();
    // a finger's or a pen's click, if it makes one, is still to come (below)
    if (e.pointerType !== 'mouse') { p.lifted = e.timeStamp; return; }
    // a mouse's own click comes before this timer, and ends the press
    setTimeout(() => { if (press === p) click(pressed(page, p), e); }, 0);
  }, true);
  window.addEventListener('keydown', (e) => { if (e.key !== ' ') drop(); else if (!e.repeat) begin('key', e.target, 'button'); }, true);
  window.addEventListener('keyup', (e) => {
    const p = press;
    if (p?.by !== 'key' || e.key !== ' ') return;
    setTimeout(() => { if (press === p) { const now = pressed(page, p); click(now === document.activeElement ? now : null, e); } }, 0);
  }, true);
  window.addEventListener('click', (e) => {
    const p = press;
    if (!p) return;
    const now = pressed(page, p);
    if (p.el.contains(e.target as Node) || now?.contains(e.target as Node)) return drop();
    if (p.lifted === undefined) return;
    // the click a finger or a pen made, on something else: it comes soon after the lift, with no other press between.
    // Where a redraw moved the control pressed, or took it away, that control gets the click, or, gone, nothing does.
    // By time, since not every browser gives a click its finger's id
    const r = now?.getBoundingClientRect();
    if (e.timeStamp - p.lifted > 700 || (r && r.left === p.stood?.left && r.top === p.stood?.top) || !(now || p.k)) return drop();
    e.preventDefault(); e.stopImmediatePropagation(); click(now, e);
  }, true);
  // taken by the browser for a scroll or a menu (a Mac's Ctrl+click), or scrolled away with the wheel
  for (const type of ['pointercancel', 'contextmenu', 'wheel']) window.addEventListener(type, drop, { capture: true, passive: true });
}
// this device's push subscription, on a box, once notifications are on: hubSettingsState.pushSub (the shell writes it)
const notifyOn = () => (hs.box?.push ? Boolean(hubSettingsState.pushSub) : hs.NOTIFY_OK && Notification.permission === 'granted');
export function paintSettings(): void {
  if (hs.selected !== hs.SETTINGS) return;
  const page = $('hub-settings');
  // kit-2080: a message raised, cleared or dismissed shows in its row at once (failed, below)
  if (!watching) flashState().on(paintSettings);
  watchPresses(page);
  // read before anything moves: a row made again takes its control out of the old one
  const had: Loose = page.contains(document.activeElement) ? document.activeElement : null;
  const head = keep('head', [], () => { const d = el('div', 'ov-head'); d.append(el('h2', '', 'Settings')); return [d]; });
  const view = hs.box?.level === 'view';
  const sec = (name: string, rows: HTMLElement[][]) => { const [d] = keep(`sec:${name}`, [], () => { const s = el('div', 'sec'); s.append(el('div', 'lbl', name), el('div', 'rows')); return [s]; }); place(d.lastElementChild as HTMLElement, rows.flat()); return d; };
  // a row, by its key and name: made again only when its words, or the words, class or address of its value, change
  const row = (name: string, key: string, value: HTMLElement, desc: string, yours = false) => keep(`row:${key}:${name}`, [value === testBtn ? 'test' : value.id || value.outerHTML, desc, yours], () => setRow(name, key, value, desc, yours));
  // kit-2080: why the last try on a row failed, under it. The flash that says so shows on the Overview alone (flash@3);
  // the row reads the same message, so the two go together: at the next try, or once it is dismissed there
  const failed = (key: string) => {
    const f = flashState().list().find((x) => x.key === key);
    return f ? keep(`failed:${key}`, [f.text], () => { const d = el('div', 'set-desc oa-err', f.text); d.setAttribute('role', 'alert'); Object.assign(d.style, { marginTop: '-8px', overflowWrap: 'anywhere' }); return [d]; }) : [];
  };
  const text = (t: string, cls = '') => el('span', cls, t);
  const link = (href: string, words: string) => { const a = document.createElement('a'); a.href = href; a.textContent = words; a.dataset.k = `settings:${words}`; return a; };
  // This machine: on a box, the box line's parts; on a laptop, which kit serves this hub
  const parts = boxLine(hs.box?.image ?? null, hs.hubSeen) as Loose;
  const machine: Loose[] = [];
  if (hs.box && parts) {
    const [rel, hub, ...tools] = parts;
    machine.push(row('Box release', 'DEVTEAM_KIT_RELEASE', text(rel.text.replace(/^Box /, '')), 'the box image this machine runs'));
    machine.push(row('Hub', 'hub', text(hub.text, hub.amber ? 'amber' : ''), 'the kit whose hub you are reading; each project keeps its own kit'));
    for (const x of tools) { const i = x.text.lastIndexOf(' '); machine.push(row(x.text.slice(0, i), 'DEVTEAM_BOX_TOOLS', text(x.text.slice(i + 1)), 'the version on this box')); }
  } else {
    const kit = hs.hubSeen && typeof hs.hubSeen.kit === 'string' && hs.hubSeen.kit ? tLine(hs.hubSeen.kit, 64) : 'a kit outside its project';
    machine.push(row('Hub served by kit', 'hub', text(kit), 'the kit whose hub you are reading; each project keeps its own kit'));
  }
  const groups = [sec('This machine', machine)];
  // a gateway that names a role: Your sign-in (and People, for the owner and admins), kept nodes;
  // an older one, or a laptop: today's Signing in › Passkeys
  const oa = hubSettingsState.OA_ROLES.includes(hs.box?.role);
  if (oa) {
    if (!OA.loading && (!OA.at || (!oaBusy() && Date.now() - OA.at > 9000))) oaLoad();
    if (!SEC.signIn) oaDrawSignIn();
    if (Array.isArray(OA.grants) && !SEC.grants?.oaBody.childElementCount) oaDrawGrants();
    if (hs.box?.people && OA.list && !SEC.people) oaDrawPeople();
    groups.push(...oaGroups());
  } else if (hs.box?.passkeys) groups.push(sec('Signing in', [row('Passkeys', 'passkeys', link(hs.box.passkeys, 'Manage'), 'the keys that may open this hub and its dashboards; add one per device, remove a lost one', true)]));
  // Notifications: the control itself (one node, kept: notifyControl writes into it), then a test once they're on
  // View: a disabled Off in place of the control (kept off the page, in #hub-later), and no Test row
  let notifyNode = $('notify');
  if (view) {
    $('hub-later').append(notifyNode);
    notifyNode = el('button', 'ghost mini', 'Off');
    notifyNode.type = 'button';
    notifyNode.id = 'view-notify';
    notifyNode.setAttribute('aria-disabled', 'true');
    notifyNode.title = 'View only: notifications are for Full people';
    notifyNode.dataset.k = 'settings:notify-off';
    notifyNode.onclick = () => oaToast('View only: notifications are for Full people');
  }
  // View can't change it, so it isn't marked yours (the mock's own())
  const notes = [row('New Inbox items', 'on this device', notifyNode, 'a notification on this device when any project asks you something', !view), view ? [] : failed('push-perm')];
  if (notifyOn() && !view) {
    // one button, kept: its answer ("Test sent") and its focus outlive the 10 s repaint
    if (!testBtn) {
      const b: Loose = testBtn = el('button', '', 'Send a test');
      b.type = 'button';
      b.dataset.k = 'settings:test';
      b.onclick = async () => {
        unflash('push-test');
        b.disabled = true;
        try {
          if (hs.box?.push) {
            const r = await fetch('/push/test', pushTestInit((hubSettingsState.pushSub as Loose).endpoint));
            if (!r.ok) throw new Error((await r.json()).error);
          } else {
            new Notification('devteam', { body: 'A test notification from this hub' });
          }
          toast('Test sent');
        } catch (e) { flash({ key: 'push-test', tone: 'error', text: `Test failed: ${(e as Loose).message}` }); }
        finally { b.disabled = false; }
      };
    }
    const b = testBtn;
    notes.push(row('Test', 'on this device', b, 'send one now, to see that this device gets them'), failed('push-test'));
  }
  groups.push(sec('Notifications', notes));
  if (hs.box?.previews) {
    const a = document.createElement('a');
    a.href = hs.box.previews;
    a.textContent = 'Previews';
    a.dataset.k = 'settings:Previews';
    groups.push(sec('Serving', [row('Previews', 'previews', a, 'the live previews this box runs for drafts')]));
  }
  // whatever had the keyboard keeps it: the same element when it is kept (the Notify control, the
  // Test button), else the new one with its data-k
  place(page, [...head, ...(view ? keep('view', [], () => [el('div', 'view-line', 'View only: you can change your own sign-in methods here; the rest is read-only.')]) : []), ...(oa && OA.askFresh ? [oaFreshNote()] : []), ...groups]);
  if (had && had !== document.activeElement) (had.isConnected ? had : had.dataset.k ? page.querySelector(`[data-k="${CSS.escape(had.dataset.k)}"]`) : null)?.focus({ preventScroll: true });
}

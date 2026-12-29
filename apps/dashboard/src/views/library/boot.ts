// kit-1002: library's statements that index.html runs at load, in its order (APPS.md: a view's module starts no work at
// its top level): the Library's ask of the fetch of origin (artRemotePing), the thumbnails' policy listener and their
// viewer observer, and the viewer bar's click and Escape listeners and its observer. bootLibrary() runs them once,
// from LibraryClient's effect. artRemotePing is index.html's const, assigned here once (render.ts reads it): null
// until the boot.
import { flash, unflash } from '../../shared/flash/flash';
import { pageClock } from '../board/changelog';
import { load, redrawNow, reportFailure } from '../data';
import { STALE, sending } from '../data/boot';
import { OVERLAYS } from '../data/press';
import { peekFor } from '../peeks';
import { $ } from '../shell/page';
import { shell } from '../shell/state';
import { viewerState } from '../viewer/state';
import { renderLibrary } from './render';
import { THUMBS, thumbOut, thumbsFill } from './thumbs';
import { avMoreDraw, avPick, avPop, avPopsClose, avVersOpen } from './versions';
// `Loose` is `any`: index.html's values have no declared types. A cast `(x as Loose)` or a `!` is a type only (SWC
// strips it; spec A4). Many are there because another view's stub returns `never`: the compiler reads the code
// after a call into one as unreachable and types its names `never`. That view's port makes them unneeded.
type Loose = any;


export let artRemotePing: Loose = null;

// Archive and Restore on a card (kit-2186; the route, artifact-archive@1 §2). The card changes tab at once: an overlay
// on the page's data, as press() lays one. The answer then toasts, with Undo (the other press), or takes the overlay
// off, so the card goes back, and flashes the route's words. press() itself reads a refusal's `error`, which this
// route doesn't send. An Undo is often pressed before any read has the first press, so data that agrees with it can be
// older than both. So the overlay goes by the read, not by what it says: once one begun after the answer has ended, at
// the next draw of a good read not marked stale, which has the press and anything done since. ARCHIVING: the slugs on
// their way; a second press on one is none.
export const ARCHIVING = new Set<string>();
export async function archiveTo(slug: string, archived: boolean): Promise<void> {
  if (ARCHIVING.has(slug)) return;
  const key = `press:archive:${slug}`;
  const isIt = (a: Loose) => a.slug === slug && a.at === 'main';
  const as = archived ? { at: new Date().toISOString(), by: 'owner', goal: null, via: 'owner' } : undefined;
  const ov = {
    confirmedAt: 0,
    data: (d: Loose) => ({ ...d, library: { ...d.library, artifacts: (d.library?.artifacts ?? []).map((a: Loose) => (isIt(a) ? { ...a, archived: as } : a)) } }),
    agrees: () => pageClock.READ_OK && !STALE,
  };
  // an earlier press's, confirmed but not yet read back (an Undo pressed at once): a refusal puts that one back
  const was = OVERLAYS.get(key);
  ARCHIVING.add(slug);
  OVERLAYS.set(key, ov);
  redrawNow();
  let words: string | null = null, status: number | undefined;
  try {
    const r = await sending(() => fetch(`/api/artifact/archive?slug=${encodeURIComponent(slug)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived }) }));
    status = r.status;
    const j = await r.json().catch(() => null);
    if (!r.ok || j?.ok !== true) words = typeof j?.words === 'string' && j.words ? j.words : `the server answered ${r.status}`;
  } catch { words = 'no answer came back. Reload the page to see where this artifact is now.'; }
  ARCHIVING.delete(slug);
  if (words !== null) {
    if (was) OVERLAYS.set(key, was);
    else OVERLAYS.delete(key);
  }
  redrawNow();
  unflash(key);
  if (words === null) (window as Loose).toast(archived ? 'Archived' : 'Restored', { undo: { run: () => {
    // a toast left from before a later press: the card is already where its Undo would put it
    if (!!((shell.DATA as Loose)?.library?.artifacts ?? []).find(isIt)?.archived === archived) void archiveTo(slug, !archived);
  } } });
  else {
    reportFailure({ action: 'artifact-archive', status, id: slug });
    flash({ key, tone: 'error', clears: 'sticky', text: `Not saved: ${words}`, action: { label: 'Open', run: () => { location.hash = peekFor('lib', `artifact:${slug}`); } } });
  }
  await load({ force: true });
  ov.confirmedAt = Date.now();
}

export function bootLibrary() {
// The Library's ask of the dashboard's fetch of origin (kit-750): while the page (a viewer tab too) is
// seen and shows the Library or an artifact on its stage, a POST of /api/artifact-remote every 10 s,
// one ask at a time, given up after 5 s. The POST is the demand that keeps origin fetched (a GET only
// reads, org-access A13); a closed or hidden page asks nothing, so nothing is fetched. A moved rev (a fetch moved a ref) loads the data at once (forced, past a
// read already out) rather than at the next poll; a change in stale draws the Library again. now() asks at once under the same guards,
// when the last ask is over 10 s old (renderLibrary, so opening the Library doesn't wait).
artRemotePing = (() => {
  let last: Loose = null, askedAt = 0, inFlight = false;
  const tick = async () => {
    if (document.visibilityState !== 'visible' || !(shell.PAGE_NOW === 'library' || viewerState.TS.kind === 'artifact') || inFlight) return;
    inFlight = true;
    askedAt = Date.now();
    const c = new AbortController(), t = setTimeout(() => c.abort(), 5000);
    let j: Loose = null;
    // a failed or given-up ask is no answer: the next tick asks again
    try {
      const r = await fetch('/api/artifact-remote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: c.signal, cache: 'no-store' });
      j = r.ok ? await r.json() : null;
    } catch {} finally { clearTimeout(t); inFlight = false; }
    if (!j || typeof j !== 'object') return;
    const was = last;
    last = j;
    if (was && was.rev !== j.rev) load({ force: true });
    else if (!!was?.stale !== !!j.stale && shell.PAGE_NOW === 'library' && shell.DATA) renderLibrary((shell.DATA as Loose).library);
  };
  setInterval(tick, 10000);
  document.addEventListener('visibilitychange', () => void tick());
  return { now() { if (Date.now() - askedAt > 10000) void tick(); }, status: () => last };
})();
// a card's Archive and Restore; the grid keeps its node, its cards don't
$('lib-grid')!.addEventListener('click', (e: Loose) => {
  const b = e.target instanceof Element ? e.target.closest('[data-lib-archive], [data-lib-restore]') : null;
  if (b && !b.disabled) void archiveTo(b.dataset.libArchive ?? b.dataset.libRestore, b.dataset.libArchive !== undefined);
});
// a frame this page's frame-src refuses (on a laptop, a preview's own origin) goes at once, before Chrome's
// error page shows in it: the blocked address's origin must be the frame's exactly
document.addEventListener('securitypolicyviolation', (e: Loose) => {
  if (!String(e.violatedDirective).startsWith('frame-src')) return;
  let o: Loose;
  try { o = new URL(e.blockedURI).origin; } catch { return; }
  let out = false;
  for (const b of [...THUMBS.live]) {
    try { if (new URL((b as Loose).dataset.thumbSrc, location.href).origin === o) { thumbOut(b, 'failed'); out = true; } } catch {}
  }
  if (out) thumbsFill();
});
// the viewer opened or closed: its frames out, or back into the boxes in view
new MutationObserver(() => { if (THUMBS.io) thumbsFill(); }).observe(($('artifact-view') as Loose), { attributes: true, attributeFilter: ['hidden'] });
// the pill opens its list, an option shows its version, the tile opens its menu; a click anywhere else closes them
document.addEventListener('click', (e: Loose) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  const o = t.closest('#av-vers [role="option"]');
  if (o) return void avPick(o);
  const list = $('av-vers'), menu = $('av-pub-menu'), more = $('av-more-menu');
  // one pop open at a time
  const only = (keep: Loose) => { for (const el of [list, menu, more]) if (el && el !== keep && !el.hidden) avPop(el, false); };
  if (t.closest('#av-ver')) {
    only(list);
    return void (list!.hidden ? avVersOpen() : avPop(list, false));
  }
  if (menu && t.closest('button#av-pub')) {
    only(menu);
    return void avPop(menu, menu.hidden);
  }
  if (more && t.closest('#av-more')) {
    only(more);
    // drawn afresh on opening, so a Copied from the last time doesn't stay
    if (more.hidden) { (more as Loose)._html = null; avMoreDraw(); }
    return void avPop(more, more.hidden);
  }
  // a link or Copy public link picked closes its menu; a disabled item and its reason leave it open
  if (!t.closest('.av-pop') || t.closest('#av-pub-menu a, #av-more-menu a, #av-more-menu button:not(:disabled):not([data-forget])')) avPopsClose();
});
// Escape with a list open over the shown viewer closes only the list, never the viewer: ahead of every other Escape
// (capture, on window); with the viewer hidden it holds nothing
window.addEventListener('keydown', (e: Loose) => {
  if (e.key !== 'Escape' || $('artifact-view')!.hidden) return;
  const open = ['av-vers', 'av-pub-menu', 'av-more-menu'].map((id: Loose) => $(id)).filter((el: Loose) => el && !el.hidden);
  if (!open.length) return;
  e.stopImmediatePropagation();
  e.preventDefault();
  for (const el of open) avPop(el, false);
}, true);
// the viewer closed (however: X, Back, Escape, a route): its lists close with it
new MutationObserver(() => { if ($('artifact-view')!.hidden) avPopsClose(); }).observe(($('artifact-view') as Loose), { attributes: true, attributeFilter: ['hidden'] });
}

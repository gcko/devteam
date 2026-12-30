// kit-1008: the hub's address rules, moved from hub.html (spec, The lib modules). No imports and no DOM:
// compiled to lib-dist/lib/hub-shell-head.js and unit-tested on Node.

export type HubHead = { key: string; head: string | null; ot: string | null };

// #<key>[/<dashboard head>], #overview[?ot=<operator thread id>], #settings and #terminal. The key is
// written URI-encoded, so the first literal '/' ends it; it is decoded only after that split, and the
// dashboard's head after it is kept exactly as written.
export function hubHead(hash: string): HubHead {
  const raw = String(hash).replace(/^#/, '');
  const cut = raw.indexOf('/');
  const first = cut < 0 ? raw : raw.slice(0, cut);
  const q = first.indexOf('?');
  let key = '';
  try { key = decodeURIComponent(q < 0 ? first : first.slice(0, q)); } catch {}
  const rest = cut < 0 ? '' : raw.slice(cut + 1);
  let ot: string | null = null;
  if (key === 'overview' && cut < 0 && q >= 0) ot = new URLSearchParams(first.slice(q + 1)).get('ot') || null;
  return { key, head: rest ? `#${rest}` : null, ot };
}

// A project's address on a box whose gateway gives ids, /<id>[/<dashboard head without #>] (its pathname and
// search): the key is the id, the head has its # back. Null for any other path, a laptop's among them.
export function pathHead(path: string): HubHead | null {
  const m = /^\/(p-[a-z2-7]{8})(?:\/(.*)|\?.*)?$/.exec(String(path));
  return m && { key: m[1], head: m[2] ? `#${m[2]}` : null, ot: null };
}
// A project's address at a head. The head is its frame's word, and a path isn't kept as written the way a hash is:
// '..' can leave /<id>/, and a backslash (read as a slash), a second # or a tab opens another view. So the address is
// parsed as the browser will, and is the bare /<id> unless it is still under /<id>/ and decodes to the same view.
export function pathOf(id: string, head: string): string {
  const bare = `/${id}`;
  if (!head) return bare;
  const to = `${bare}/${head.slice(1)}`;
  try {
    const u = new URL(to, 'http://h');
    const got = u.pathname + u.search;
    if (u.host === 'h' && !u.hash && got.startsWith(`${bare}/`) && decodeURIComponent(got) === decodeURIComponent(to)) return got;
  } catch {}
  return bare;
}

// a history entry the hub wrote
export const hubMarked = (s: unknown): boolean => Boolean(s) && typeof s === 'object' && (s as { hub?: unknown }).hub === 1 && typeof (s as { key?: unknown }).key === 'string';

// the entry hubAddr writes: marked with its key (the id at a project's path, else the hash's first part, as written)
export function addrState(url: string): { hub: 1; key: string } {
  return { hub: 1, key: pathHead(url)?.key ?? String(url).replace(/^\/?#/, '').split('/')[0].split('?')[0] };
}

// the Overview's address: the operator thread open on it, if one with a name is
export const tlHashOf = (open: unknown): string => (open && !String(open).startsWith('pending-') ? `#overview?ot=${encodeURIComponent(String(open))}` : '#overview');

// a project's kept head: the last its frame said, or '' (hubKept's test)
export const keptHead = (head: unknown): string => (typeof head === 'string' && head.length > 1 ? head : '');

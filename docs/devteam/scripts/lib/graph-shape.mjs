/* imports start */
import path from 'node:path';
import { depCycles } from './next-moves.mjs';
import { sh } from './base.mjs';
/* imports end */
/* graph-shape start */
// The graph's shape (graph --shape): why the fleet can or can't run more at once, from the open
// tickets alone. Pure: nodes are [{ id, deps: [open ids it waits on], ready, in_flight, held }],
// why(from, to) classes an edge { class: real | collision | hand | unknown, files }. Edges inside a
// dependency cycle are left out of the numbers (cycles counts them; T9c names each). Counts tickets:
//   depth         the critical path's length, the longest line of unmerged dependencies
//   critical_path its ids, the first to merge first
//   width         the most tickets that could run at once with unlimited capacity (the largest set
//                 no two of which depend on each other, however far down: Dilworth, n - a matching)
//   frontier      how many could run in each round if each took one round and all ran at once
//   path_edges    the critical path's edges, each with its class
//   best_cuts     up to 3 edges whose removal shortens the critical path most, with what it falls to
//   collision_files the files that order the most open edges by collision
export function graphShape(nodes, why = () => ({ class: 'unknown', files: [] })) {
  const ids = nodes.map((n) => n.id).sort();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const raw = new Map(ids.map((id) => [id, [...new Set(byId.get(id).deps)].filter((d) => byId.has(d)).sort()]));
  const cyc = depCycles(raw);
  const deps = new Map(ids.map((id) => [id, raw.get(id).filter((d) => !(cyc.has(id) && cyc.has(d) && cyc.get(id).key === cyc.get(d).key))]));
  const longest = (g) => {
    const best = new Map();
    const order = [];
    const seen = new Set();
    for (const s0 of ids) {
      const st = [[s0, false]];
      while (st.length) {
        const [v, done] = st.pop();
        if (done) { order.push(v); continue; }
        if (seen.has(v)) continue;
        seen.add(v);
        st.push([v, true]);
        for (const d of g.get(v)) if (!seen.has(d)) st.push([d, false]);
      }
    }
    for (const v of order) {
      let top = null;
      for (const d of g.get(v)) if (!top || best.get(d).len > top.len || (best.get(d).len === top.len && d < top.id)) top = { len: best.get(d).len, id: d };
      best.set(v, { len: (top?.len ?? 0) + 1, prev: top?.id ?? null });
    }
    let end = null;
    for (const v of ids) if (!end || best.get(v).len > best.get(end).len) end = v;
    const path = [];
    for (let x = end; x; x = best.get(x).prev) path.unshift(x);
    return { len: end ? best.get(end).len : 0, path, best };
  };
  const L = longest(deps);
  const edges = [];
  for (const a of ids) for (const b of deps.get(a)) edges.push([a, b]);
  const classed = new Map(edges.map(([a, b]) => [`${a}>${b}`, why(a, b) ?? { class: 'unknown', files: [] }]));
  const edgeOf = (a, b) => ({ from: a, to: b, ...classed.get(`${a}>${b}`) });
  // the critical path's edges: each ticket on it waits on the one before it
  const pathEdges = L.path.slice(1).map((a, i) => edgeOf(a, L.path[i]));
  const cuts = pathEdges.map((e) => {
    const g = new Map(deps);
    g.set(e.from, deps.get(e.from).filter((d) => d !== e.to));
    const after = longest(g).len;
    return { ...e, depth_after: after, gain: L.len - after };
  }).filter((c) => c.gain > 0).sort((x, y) => y.gain - x.gain || (y.class === 'collision') - (x.class === 'collision') || x.from.localeCompare(y.from)).slice(0, 3);
  // reach: what each ticket waits on, however far down
  const reach = new Map();
  for (const v of [...ids].sort((x, y) => L.best.get(x).len - L.best.get(y).len)) {
    const r = new Set();
    for (const d of deps.get(v)) { r.add(d); for (const x of reach.get(d)) r.add(x); }
    reach.set(v, r);
  }
  // the largest antichain: n less a maximum matching of u -> v (v reached from u)
  const match = new Map();
  const tryKuhn = (u, seen) => {
    for (const v of reach.get(u)) {
      if (seen.has(v)) continue;
      seen.add(v);
      if (!match.has(v) || tryKuhn(match.get(v), seen)) { match.set(v, u); return true; }
    }
    return false;
  };
  let matched = 0;
  for (const u of ids) if (tryKuhn(u, new Set())) matched++;
  const frontier = [];
  for (const v of ids) { const k = L.best.get(v).len - 1; frontier[k] = (frontier[k] ?? 0) + 1; }
  const files = new Map();
  for (const [k, c] of classed) if (c.class === 'collision') for (const f of c.files ?? []) files.set(f, (files.get(f) ?? 0) + 1);
  return {
    open: ids.length, ready: nodes.filter((n) => n.ready).length, in_flight: nodes.filter((n) => n.in_flight).length, held: nodes.filter((n) => n.held).length,
    depth: L.len, critical_path: L.path, width: ids.length - matched, frontier: [...frontier].map((x) => x ?? 0),
    cycles: new Set([...cyc.values()].map((c) => c.key)).size,
    path_edges: pathEdges, best_cuts: cuts,
    collision_files: [...files].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 5).map(([file, n]) => ({ file, edges: n })),
  };
}
// parallelism-low: the graph, not capacity, is what keeps the fleet from running more. Open work is
// at least PARALLEL_RATIO times what is in flight and ready together, nothing ready waits for a slot
// (a cap or memory would be the limit then), and the critical path is PARALLEL_DEPTH or more deep.
export const PARALLEL_RATIO = 3, PARALLEL_DEPTH = 4;
export function parallelismFinding(sh, capFull) {
  const running = sh.in_flight + sh.ready;
  if (capFull || sh.open < PARALLEL_RATIO * Math.max(1, running) || sh.depth < PARALLEL_DEPTH) return null;
  const cuts = sh.best_cuts.map((c) => `${c.from} on ${c.to} (${c.class}${c.files?.length ? `: ${c.files.slice(0, 2).join(', ')}` : ''}; depth ${sh.depth} to ${c.depth_after})`);
  const files = sh.collision_files.map((f) => `${f.file} (${f.edges})`);
  return { severity: 'medium', kind: 'parallelism-low', subject: 'graph', detail: `${sh.open} open tickets, ${sh.in_flight} in flight and ${sh.ready} ready: the critical path is ${sh.depth} deep and at most ${sh.width} could run at once${cuts.length ? `; best cuts: ${cuts.join('; ')}` : ''}${files.length ? `; collision files: ${files.join(', ')}` : ''}`, suggestion: 'make the best cut: name the parts each ticket changes (path#name) where whole-file touches order them, split the file, drop a collision edge after a review, or re-plan; or record why not (supervisor.md §5; graph --shape)' };
}
/* graph-shape end */

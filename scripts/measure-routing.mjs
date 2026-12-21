import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const interior = (a, x) => a.lo < x && x < a.hi;
const includes = (a, x) => a.lo <= x && x <= a.hi;
const intersect = (a, b) => Math.min(a.hi, b.hi) > Math.max(a.lo, b.lo);

// Study only rendered external orthogonal traces. Length counts each routed
// segment in the file. Unique length unions coincident same-net traces.
// A bridge crossing must lie strictly inside both straight runs.
export function metrics(traces, bodies = []) {
  let length = 0,
    bends = 0;
  const lines = new Map(),
    penetrations = new Map(),
    own = new Map();
  for (const [wire, { net, route, ends = [] }] of traces.entries()) {
    if (!net || !route.length) throw Error('unresolved wire ' + wire);
    let direction = '';
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1],
        b = route[i];
      if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) throw Error('invalid point');
      if (a.x === b.x && a.y === b.y) continue;
      if (a.x !== b.x && a.y !== b.y) throw Error('non-orthogonal trace');
      const horizontal = a.y === b.y,
        axis = horizontal ? 'x' : 'y';
      const v = horizontal ? a.y : a.x;
      const lo = Math.min(a[axis], b[axis]),
        hi = Math.max(a[axis], b[axis]);
      length += hi - lo;
      if (direction && direction !== axis) bends++;
      direction = axis;
      const key = JSON.stringify([net, axis, v]);
      if (!lines.has(key)) lines.set(key, []);
      const line = { net, axis, v, lo, hi };
      lines.get(key).push(line);
      for (const { id, left, top, right, bottom } of bodies) {
        const hits = horizontal
          ? top < v && v < bottom && intersect(line, { lo: left, hi: right })
          : left < v && v < right && intersect(line, { lo: top, hi: bottom });
        if (hits)
          (ends.includes(id) ? own : penetrations).set(JSON.stringify([wire, id]), {
            wire,
            net,
            id,
          });
      }
    }
  }
  const runs = [];
  for (const list of lines.values()) {
    let last;
    for (const entry of list.sort((a, b) => a.lo - b.lo)) {
      if (last && entry.lo <= last.hi) last.hi = Math.max(last.hi, entry.hi);
      else runs.push((last = { ...entry }));
    }
  }
  const uniqueLength = runs.reduce((n, l) => n + l.hi - l.lo, 0);
  const crossings = new Map(),
    contacts = new Map(),
    overlaps = [];
  for (let i = 0; i < runs.length; i++) {
    const a = runs[i];
    for (let j = 0; j < i; j++) {
      const b = runs[j];
      if (a.net === b.net) continue;
      const nets = [a.net, b.net].sort();
      if (a.axis === b.axis) {
        if (a.v !== b.v) continue;
        const lo = Math.max(a.lo, b.lo),
          hi = Math.min(a.hi, b.hi);
        if (lo < hi) overlaps.push({ nets, axis: a.axis, v: a.v, lo, hi });
        else if (lo === hi) {
          const [x, y] = a.axis === 'x' ? [lo, a.v] : [a.v, lo];
          contacts.set(x + ',' + y, { nets, x, y });
        }
        continue;
      }
      const [h, v] = a.axis === 'x' ? [a, b] : [b, a];
      const x = v.v,
        y = h.v;
      if (!includes(h, x) || !includes(v, y)) continue;
      (interior(h, x) && interior(v, y) ? crossings : contacts).set(x + ',' + y, { nets, x, y });
    }
  }
  return {
    wires: traces.length,
    length,
    uniqueLength,
    bends,
    crossings: crossings.size,
    overlaps: overlaps.length,
    contacts: contacts.size,
    penetrations: penetrations.size,
    ownPenetrations: own.size,
    details: {
      crossings: [...crossings.values()],
      overlaps,
      contacts: [...contacts.values()],
      penetrations: [...penetrations.values()],
      ownPenetrations: [...own.values()],
    },
  };
}

export async function measure(root, ir) {
  if (!Array.isArray(ir.components) || Object.hasOwn(ir, 'layout')) throw Error('expected bare IR');
  const editor = pathToFileURL(resolve(root, 'packages/editor') + '/');
  const { prepare, index } = await import(new URL('model.js', editor));
  const { scene } = await import(new URL('draw.js', editor));
  const p = prepare({ ir }),
    points = index(p),
    { routes, blocked } = scene(p);
  if (routes.length !== p.layout.wires.length) throw Error('unmatched routes');
  const traces = p.layout.wires.map(({ a, b }, i) => {
    const net = points.get(a)?.net;
    if (!net || points.get(b)?.net !== net) throw Error('wire has disjoint endpoints');
    const ends = [a, b].filter((k) => !points.get(k).junction).map((k) => JSON.parse(k)[0]);
    return { net, route: routes[i], ends };
  });
  // The editor reserves the body box at the part centre before its leads.
  // Use the exact exclusion boxes rather than guessing footprint sizes.
  const bodies = p.layout.parts.map(({ id, x, y }) => {
    const box = blocked.find((b) => b.left + b.right === 2 * x && b.top + b.bottom === 2 * y);
    if (!box) throw Error('missing body box ' + id);
    return { id, ...box };
  });
  return metrics(traces, bodies);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [root, ...files] = process.argv.slice(2);
  if (!files.length) throw Error('expected checkout root and one or more bare IR files');
  for (const file of files) {
    const result = await measure(root, JSON.parse(readFileSync(file, 'utf8')));
    if (!process.env.DETAILS) delete result.details;
    console.log(JSON.stringify({ file, ...result }));
  }
}

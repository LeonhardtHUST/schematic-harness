// Rectilinear routing on the grid formed by terminals and escape channels.
// Each state records the arrival axis so bends have a real cost.
function push(heap, value) {
  let i = heap.length;
  while (i) {
    const parent = (i - 1) >> 1;
    if (heap[parent][0] <= value[0]) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = value;
}
function pop(heap) {
  const result = heap[0],
    last = heap.pop();
  if (heap.length) {
    let i = 0;
    while (i * 2 + 1 < heap.length) {
      let child = i * 2 + 1;
      if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++;
      if (heap[child][0] >= last[0]) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
  }
  return result;
}

export function routeBanks(parts, pads, obstacles, dense = false) {
  // Bound interactive work on imported documents before allocating the grid.
  if (pads.length > 160) return;
  const offsets = dense ? [22, 45, 70, 95, 120, 145, 170, 195] : [36, 68, 104];
  const axis = (coord, normal) =>
    [
      ...new Set(
        pads.flatMap((p) => {
          const v = p[coord],
            d = p[normal];
          return d ? [v, ...offsets.map((step) => v + step * d)] : [v];
        }),
      ),
    ].sort((a, b) => a - b);
  const xs = axis('x', 'dx'),
    ys = axis('y', 'dy');
  for (const [coords, field] of [
    [xs, 'x'],
    [ys, 'y'],
  ]) {
    const first = coords[0],
      last = coords.at(-1);
    coords.unshift(first - 112, first - 72, first - 40);
    coords.push(last + 40, last + 72, last + 112);
    for (const box of obstacles) {
      // A line through the centre prevents a single edge jumping across a body.
      if (!coords.includes(box[field])) coords.push(box[field]);
      for (const sign of [-1, 1]) {
        const v = box[field] + sign * (box[field === 'x' ? 'w' : 'h'] + 54);
        if (coords.every((x) => Math.abs(x - v) >= 18)) coords.push(v);
      }
    }
    coords.sort((a, b) => a - b);
  }
  if (dense) {
    for (const box of obstacles)
      for (const sign of [-1, 1])
        for (let i = 1; i <= 7; i++) {
          const line = box.y + sign * (box.h + 28 * i);
          if (ys.every((row) => Math.abs(row - line) >= 18)) ys.push(line);
        }
    ys.sort((a, b) => a - b);
  }
  const width = xs.length,
    size = width * ys.length;
  if (size > 24000) return;
  const x = (i) => xs[i % width],
    y = (i) => ys[Math.floor(i / width)];
  const point = (i) => ({ x: x(i), y: y(i) });
  const blocked = new Uint8Array(size),
    occupied = new Uint8Array(size);
  const edges = Array.from({ length: size }, () => []);
  for (let i = 0; i < size; i++) {
    const a = x(i),
      b = y(i);
    blocked[i] = obstacles.some((o) => Math.abs(a - o.x) < o.w && Math.abs(b - o.y) < o.h) ? 1 : 0;
    if (blocked[i]) continue;
    for (const step of [1, width]) {
      const j = i - step;
      if (j < 0 || blocked[j] || (step === 1 && i % width === 0)) continue;
      const axis = step === 1 ? 0 : 1,
        dist = a - x(j) + b - y(j);
      edges[i].push([j, axis, dist]);
      edges[j].push([i, axis, dist]);
    }
  }
  const groups = new Map(),
    ports = new Map();
  for (const p of pads) {
    const i = xs.indexOf(p.x) + width * ys.indexOf(p.y);
    if (ports.has(i) || blocked[i]) return;
    ports.set(i, p);
    if (!p.net) continue;
    if (!groups.has(p.net)) groups.set(p.net, []);
    groups.get(p.net).push(i);
  }
  // Keep an escape channel clear at each terminal until it is connected.
  const escapes = new Map(),
    near = new Set();
  for (const [i, p] of ports) {
    const step = p.dx + p.dy * width;
    if (!p.net) continue;
    for (let j = i + step; j >= 0 && j < size; j += step) {
      escapes.set(j, p.net);
      if (Math.abs(x(j) - x(i)) + Math.abs(y(j) - y(i)) >= 18) break;
      near.add(j);
    }
  }
  const distance = new Float64Array(size * 2),
    prev = new Int32Array(size * 2);
  function shortest(sources, tree, net) {
    const heap = [];
    distance.fill(Infinity);
    for (const i of sources) {
      const state = i * 2 + (ports.get(i).dy ? 1 : 0);
      distance[state] = 0;
      prev[state] = -1;
      push(heap, [0, state]);
    }
    while (heap.length) {
      const [cost, state] = pop(heap);
      if (distance[state] !== cost) continue;
      const i = state >> 1;
      if (tree.has(i)) {
        const path = [];
        for (let t = state; t !== -1; t = prev[t]) path.push(t >> 1);
        return path.reverse();
      }
      for (const [j, d, len] of edges[i]) {
        const target = ports.get(j),
          source = ports.get(i);
        if (escapes.has(j) && escapes.get(j) !== net) continue;
        if (target && !tree.has(j)) continue;
        if (source && source.dx * (x(j) - x(i)) + source.dy * (y(j) - y(i)) <= 0) continue;
        if (target && target.dx * (x(i) - x(j)) + target.dy * (y(i) - y(j)) <= 0) continue;
        const turn = d !== (state & 1);
        // Existing lines can be crossed only at right angles, away from bends and taps.
        if ((occupied[i] && turn) || occupied[j] & (1 << d) || (occupied[j] && tree.has(j)))
          continue;
        const score =
          cost +
          len +
          ((turn && near.has(i)) || (near.has(j) && tree.has(j)) ? 180 : 0) +
          (turn ? 52 : 0) +
          (occupied[j] ? 460 : 0);
        const next = 2 * j + d;
        if (score >= distance[next]) continue;
        distance[next] = score;
        prev[next] = state;
        push(heap, [score, next]);
      }
    }
  }
  function attempt(nets) {
    occupied.fill(0);
    let length = 0,
      turns = 0,
      crossings = 0;
    const wires = [],
      junctions = [];
    for (const [net, nodes] of nets) {
      const remaining = new Set(nodes);
      const root = nodes[0];
      remaining.delete(root);
      const tree = new Map([[root, []]]);
      while (remaining.size) {
        const path = shortest(remaining, tree, net);
        if (!path) return;
        remaining.delete(path[0]);
        for (let k = 0; k < path.length - 1; k++) {
          const a = path[k],
            b = path[k + 1];
          length += Math.abs(x(b) - x(a)) + Math.abs(y(b) - y(a));
          if (occupied[a]) crossings++;
          if (k > 0 && path[k - 1] + b !== 2 * a) turns++;
          tree.set(a, [b]);
        }
        // Retain both directions to split the tree at every branch.
        for (let k = 1; k < path.length; k++) tree.get(path[k]).push(path[k - 1]);
      }
      const keys = new Map();
      for (const [i, links] of tree) {
        if (ports.has(i)) keys.set(i, ports.get(i).key);
        else if (links.length > 2) {
          const id = 'j' + (junctions.length + 1);
          keys.set(i, id);
          junctions.push({ id, ...point(i), net });
        }
        occupied[i] |=
          links.length === 2 && links[0] + links[1] === 2 * i
            ? Math.abs(links[0] - i) === 1
              ? 1
              : 2
            : 3;
      }
      for (const [i, a] of keys) {
        for (let j of tree.get(i)) {
          const bends = [];
          let last = i;
          while (!keys.has(j)) {
            const links = tree.get(j);
            const next = links[0] === last ? links[1] : links[0];
            if (next + last !== 2 * j) bends.push(point(j));
            last = j;
            j = next;
          }
          if (j > i) {
            wires.push({ a, b: keys.get(j), bends });
          }
        }
      }
    }
    return { layout: { parts, wires, junctions }, score: crossings * 720 + length + turns * 52 };
  }
  // Short paths first preserves feedback loops. Long paths first reserves
  // through channels for buses. Compare actual geometry, including taps.
  const span = (nodes) =>
    Math.max(...nodes.map(x)) -
    Math.min(...nodes.map(x)) +
    Math.max(...nodes.map(y)) -
    Math.min(...nodes.map(y));
  const nets = [...groups].filter(([, v]) => v.length > 1).sort((a, b) => span(a[1]) - span(b[1]));

  let best;
  const orders = [nets, nets.slice().reverse()];
  if (size < 5000 && nets.length < 40) {
    const supply = ([, nodes]) => (nodes.some((i) => ports.get(i).field !== 'terminals') ? 1 : 0);
    orders.push(
      [...nets].sort((a, b) => supply(b) - supply(a)),
      [...nets].sort((a, b) => supply(a) - supply(b)),
    );
  }
  const visited = new Set();
  for (const order of orders) {
    const signature = JSON.stringify(order.map(([net]) => net));
    if (visited.has(signature)) continue;
    visited.add(signature);
    const result = attempt(order);
    if (result && (!best || result.score < best.score)) best = result;
  }
  return best?.layout;
}

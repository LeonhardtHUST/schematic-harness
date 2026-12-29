// Orient each route from the common pin and merge redundant collinear controls.
function direction(a, b) {
  return Math.sign(b.x - a.x) || 2 * Math.sign(b.y - a.y);
}

function simplify(route) {
  const path = [];
  for (const p of route) {
    if (path.length > 1 && direction(path.at(-2), path.at(-1)) === direction(path.at(-1), p))
      path.pop();
    path.push(p);
  }
  return path;
}

function compare(a, b) {
  for (let i = 1; i < a.length && i < b.length; i++) {
    const delta = a[i].x - b[i].x || a[i].y - b[i].y;
    if (delta) return delta;
  }
  return a.length - b.length;
}

function fork(a, b) {
  let i = 1;
  while (a[i] && b[i] && a[i].x === b[i].x && a[i].y === b[i].y) i++;
  if (!a[i] || !b[i]) return;
  const at = a[i - 1];
  const u = direction(at, a[i]),
    v = direction(at, b[i]);
  // Both turn away at the same corner.
  if (u === -v && i > 1 && Math.abs(u) !== Math.abs(direction(a[i - 2], at))) return at;
  // One turns while the other continues straight.
  if (u !== v) return;
  const near = (a[i].x - b[i].x || a[i].y - b[i].y) * u < 0 ? a : b;
  if (near[i + 1] && Math.abs(direction(near[i], near[i + 1])) !== Math.abs(u)) return near[i];
}

function index(map, value, item) {
  if (!map.has(value)) map.set(value, []);
  map.get(value).push(item);
}

export function branchDots(wires, routes, owners) {
  const ends = new Map();
  for (const [i, route] of routes.entries()) {
    if (route.length < 2) continue;
    index(ends, wires[i].a, route);
    index(ends, wires[i].b, route.toReversed());
  }
  const rows = new Map(),
    columns = new Map(),
    groups = [];
  for (const [pin, paths] of ends) {
    if (paths.length < 2) continue;
    // Shared prefixes are contiguous in this ordering. Each transition
    // between adjacent paths can contribute at most one new branch.
    const sorted = paths.map(simplify).sort(compare);
    const [start, next] = sorted[0];
    const split = direction(start, next) !== direction(start, sorted.at(-1)[1]);
    const marks = new Map();
    for (let i = 1; i < sorted.length; i++) {
      const point = fork(sorted[i - 1], sorted[i]);
      if (!point) continue;
      const { x, y } = point,
        key = x + ',' + y;
      if (marks.has(key)) continue;
      const mark = { pin, x, y };
      marks.set(key, mark);
      index(rows, y, mark);
      index(columns, x, mark);
    }
    groups.push({ pin, start, split, marks });
  }
  // Suppress only disputed marks. An unrelated route passing through the
  // same spot must never acquire an apparent electrical connection.
  if (rows.size)
    for (const [i, route] of routes.entries()) {
      const { a, b } = wires[i];
      for (let j = 1; j < route.length; j++) {
        const { x, y } = route[j],
          prev = route[j - 1];
        const horizontal = y === prev.y;
        const line = horizontal ? rows.get(y) : columns.get(x);
        if (!line) continue;
        for (const mark of line) {
          if (mark.pin === a || mark.pin === b) continue;
          if (
            horizontal
              ? (mark.x - x) * (mark.x - prev.x) <= 0
              : (mark.y - y) * (mark.y - prev.y) <= 0
          )
            mark.blocked = true;
        }
      }
    }
  return groups.flatMap(({ pin, start, split, marks }) => {
    const visible = [...marks.values()].filter((m) => !m.blocked);
    // Leave the original mark under an explicit editable junction.
    if (!owners.has(pin) || split || !visible.length) visible.unshift(start);
    return visible;
  });
}

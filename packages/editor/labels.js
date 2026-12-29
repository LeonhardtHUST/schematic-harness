// All boxes and label centres are in drawing coordinates, independent of symbol rotation.
export function box(x, y, w, h) {
  return { left: x - w / 2, top: y - h / 2, right: x + w / 2, bottom: y + h / 2 };
}
function hits(a, b) {
  const gap = 3;
  return (
    a.left < b.right + gap &&
    b.left < a.right + gap &&
    a.top < b.bottom + gap &&
    b.top < a.bottom + gap
  );
}
function field(text, size) {
  // JetBrains Maple Mono uses a half-width cell for Latin and two for CJK.
  let cells = 0;
  for (const char of String(text)) cells += char.codePointAt(0) >= 0x2e80 ? 2 : 1;
  return { text, size, w: Math.ceil(cells * size * 0.62), h: size };
}
function at(field, x, y) {
  return { ...field, x, y, ...box(x, y, field.w, field.h) };
}
function* slots(part, f, gap) {
  const { x, y, w, h, vertical } = part;
  const top = y - h - gap - f.h / 2,
    bottom = y + h + gap + f.h / 2;
  const right = x + w + gap + f.w / 2,
    left = x - w - gap - f.w / 2;
  const dx = Math.max(0, w - f.w / 2);
  // Horizontal fields share an edge above and below the symbol. Vertical
  // fields stack on the right, then the left. Try both before splitting.
  const horizontal = [
    [x - dx, top],
    [x - dx, bottom],
    [x + dx, top],
    [x + dx, bottom],
  ];
  const sides = [
    [right, y - 11],
    [right, y + 11],
    [left, y - 11],
    [left, y + 11],
  ];
  for (const [a, b] of vertical ? [...sides, ...horizontal] : [...horizontal, ...sides])
    yield at(f, a, b);
  // Both fields fit above or below when the opposite flank is obstructed.
  for (const [a, b] of horizontal) yield at(f, a, b + (b < y ? -22 : 22));
}
function priorities(horizontal) {
  return [
    [0, 1],
    [2, 3],
    [8, horizontal],
    [10, horizontal + 2],
    [horizontal + 1, 9],
    [horizontal + 3, 11],
    [4, 5],
    [6, 7],
    [0, 3],
    [2, 1],
    [1, 0],
    [3, 2],
    [4, 7],
    [6, 5],
    [5, 4],
    [7, 6],
  ];
}
const horizontalPairs = priorities(0),
  verticalPairs = priorities(4);
function placePair(part, fields, blocked) {
  // Keep the device name beside its designator, clear of vertical
  // supply pins. Splitting this pair can mislabel a feedback component.
  if (part.amplifier && !part.vertical && fields.every((f) => f && !f.fixed)) {
    for (const dy of [-60, 60, -88, 88]) {
      for (const side of [1, -1]) {
        const pair = fields.map((f, i) =>
          at(f, part.x + side * (12 + f.w / 2), part.y + dy + (i ? 11 : -11)),
        );
        if (pair.every((label) => !blocked.some((o) => hits(label, o)))) return pair;
      }
    }
  }
  let fallback;
  let best = Infinity;
  for (let gap = 6; gap <= 126; gap += 24) {
    const choices = fields.map((f) =>
      f && !f.fixed
        ? [...slots(part, f, gap)].map((candidate) => {
            let score = 0;
            for (const obstacle of blocked) if (hits(candidate, obstacle)) score++;
            return { candidate, score };
          })
        : null,
    );
    for (const [a, b] of part.vertical ? verticalPairs : horizontalPairs) {
      const ref = choices[0]?.[a],
        value = choices[1]?.[b];
      if (ref && value && hits(ref.candidate, value.candidate)) continue;
      const score = (ref?.score ?? 0) + (value?.score ?? 0);
      if (score < best) {
        fallback = [ref?.candidate ?? fields[0], value?.candidate ?? fields[1]];
        best = score;
        if (!score) return fallback;
      }
    }
  }
  // The register buses start 166 units from the package centre, on a
  // 26-unit pitch. A rotated bank can use the gaps between those buses.
  if (part.banked && part.vertical && fields.every((f) => f && !f.fixed)) {
    for (const side of [-1, 1]) {
      const pair = fields.map((f, i) => at(f, part.x, part.y + side * (166 + 13 + i * 26)));
      if (pair.every((label) => !blocked.some((o) => hits(label, o)))) return pair;
    }
  }
  return fallback;
}
export function arrange(parts, nets, blocked) {
  const items = parts.map(({ id, value, labels, x, y }) =>
    [field(id, 17), value == null || value === '' ? null : field(value, 16)].map((f, i) => {
      const offset = labels?.[i ? 'value' : 'ref'];
      if (!f || !offset) return f;
      const fixed = at(f, x + offset.x, y + offset.y);
      fixed.fixed = true;
      blocked.push(fixed);
      return fixed;
    }),
  );
  const result = [];
  parts.forEach((part, i) => {
    const pair = placePair(part, items[i], blocked);
    pair.forEach((item, k) => {
      if (!item) return;
      if (!item.fixed) blocked.push(item);
      result.push({ ...item, index: i, role: k ? 'value' : 'ref' });
    });
  });
  function freeSlot(f, { x, y, side, direction = 1 }) {
    const options = [
      // A 26-unit pin pitch leaves room for one label between adjacent wires.
      ...(side
        ? [
            [side * (f.w / 2 + 10), 0],
            ...[14, 38, 62].flatMap((gap) =>
              [direction * 13, -direction * 13].map((dy) => [side * (f.w / 2 + gap), dy]),
            ),
          ]
        : []),
      [0, 18],
      [0, -18],
      [f.w / 2 + 10, 0],
      [-f.w / 2 - 10, 0],
      [0, 36],
      [0, -36],
      ...[1, -1].flatMap((side) => [18, -18].map((dy) => [side * (f.w / 2 + 10), dy])),
    ];
    return options
      .map(([dx, dy]) => at(f, x + dx, y + dy))
      .find((b) => !blocked.some((o) => hits(o, b)));
  }
  for (const net of nets) {
    const f = field(net.text, 14);
    let free = freeSlot(f, net);
    // A clock or reset may fan out to both sides of several packages.
    // Try another actual terminal before falling back to the first pin.
    for (const other of net.others ?? []) {
      if (free) break;
      free = freeSlot(f, other);
    }
    // Try beyond the escape lanes first. Between vertical leads the
    // clear space is narrower than most names, so align text to the lead.
    if (!free && net.compact && net.side) free = freeSlot(f, { ...net, x: net.x + net.side * 26 });
    if (!free && net.compact) {
      for (const size of [10, 9]) {
        const small = field(net.text, size);
        const options = net.side
          ? [24, 10].flatMap((gap) =>
              [0, 13, -13].map((dy) =>
                at(small, net.x + net.side * (small.w / 2 + gap), net.y + dy),
              ),
            )
          : [13, -13, 0].flatMap((dx) =>
              // Long ADC names also fit beyond the pad, in line with the lead.
              (dx ? [0, 6, -6] : [small.w / 2 + 36, -small.w / 2 - 36]).map((dy) =>
                at({ ...small, w: small.h, h: small.w, angle: -90 }, net.x + dx, net.y + dy),
              ),
            );
        free = options.find((b) => !blocked.some((o) => hits(o, b)));
        if (!free && net.side) free = freeSlot(small, net);
        if (free) break;
      }
    }
    const visible = free ?? at(f, net.x, net.y + 18);
    blocked.push(visible);
    result.push(visible);
  }
  return result;
}

import { branchDots } from './branches.js';
import { arrange, box } from './labels.js';
import { embedFonts } from './fonts/index.js';
import { numberedPins, pins, sharedRailPin, visiblePin } from './model.js';
import { registerPinLabel } from '../logic-devices/sn74hc.js';
const escape = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const ink = '#24455a',
  wire = '#08796b',
  paper = '#ffffff';
const line = (points, stroke = ink, fill = 'none') => ({
  kind: 'path',
  points,
  stroke,
  fill,
  width: 2,
});
// Repeating the first point alone leaves two butt caps at the seam.
const outline = (points) => ({ ...line([...points, points[0]], ink, paper), closed: true });
const circle = (x, y, r, stroke = ink, fill = paper) => ({
  kind: 'circle',
  x,
  y,
  r,
  stroke,
  fill,
  width: 2,
});
const label = (x, y, text, size, fill = '#16384b') => ({
  kind: 'text',
  x,
  y,
  text: String(text),
  size,
  fill,
  angle: 0,
});
const rect = (x, y) =>
  outline([
    [-x, -y],
    [x, -y],
    [x, y],
    [-x, y],
  ]);
const arc = (cx, cy, rx, ry, start, end, n = 24) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = start + ((end - start) * i) / n;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
const curve = (a, b, c) =>
  Array.from({ length: 21 }, (_, i) => {
    const t = i / 20;
    return a.map((v, j) => v * (1 - t) ** 2 + 2 * b[j] * t * (1 - t) + c[j] * t * t);
  });
const source = [
  circle(0, 0, 20),
  line([
    [-28, 0],
    [-20, 0],
  ]),
  line([
    [20, 0],
    [28, 0],
  ]),
];
const direction = (y) => [
  line([
    [-12, y],
    [12, y],
  ]),
  line([
    [5, y - 5],
    [12, y],
    [5, y + 5],
  ]),
];
const inputs = [label(-27, -14, '+', 16), label(-27, 14, '−', 16)];
// Preserve the older voltage, current and amplifier drawings in IEEE Classic.
const classic = new Map([
  ['energy.dc_voltage_source', source],
  ['energy.dc_current_source', [...source, ...direction(0)]],
  [
    'analog.opamp',
    [
      outline([
        [-38, -36],
        [38, 0],
        [-38, 36],
      ]),
      ...inputs,
    ],
  ],
]);
const glyphs = new Map(
  Object.entries({
    'passive.resistor': [rect(28, 10)],
    'passive.inductor': [
      line(
        [0, 1, 2, 3].flatMap((i) =>
          arc(i * 14 - 21, 0, 7, 7, Math.PI, 2 * Math.PI).slice(i ? 1 : 0),
        ),
      ),
    ],
    'passive.capacitor': [
      line([
        [-28, 0],
        [-5, 0],
      ]),
      line([
        [-5, -15],
        [-5, 15],
      ]),
      line([
        [5, 15],
        [5, -15],
      ]),
      line([
        [5, 0],
        [28, 0],
      ]),
    ],
    'energy.dc_voltage_source': [
      ...source,
      line([
        [-20, 0],
        [20, 0],
      ]),
    ],
    'energy.dc_current_source': [
      ...source,
      line([
        [0, -20],
        [0, 20],
      ]),
      ...direction(-29),
    ],
    'connector.terminal': [
      circle(0, 0, 5),
      line([
        [-28, 0],
        [-5, 0],
      ]),
    ],
    'switch_control.spst': [
      line([
        [-28, 0],
        [-18, 0],
        [16, -14],
      ]),
      line([
        [18, 0],
        [28, 0],
      ]),
    ],
    'analog.opamp': [
      rect(38, 36),
      ...inputs,
      outline([
        [-12, -24],
        [-12 + 8 * Math.sqrt(3), -16],
        [-12, -8],
      ]),
      label(16, -16, '∞', 22),
    ],
    'logic_basic.and': [
      outline([[-38, -28], ...arc(8, 0, 30, 28, -Math.PI / 2, Math.PI / 2), [-38, 28]]),
    ],
    'logic_basic.or': [
      outline([
        ...curve([-38, -28], [15, -32], [38, 0]),
        ...curve([38, 0], [15, 32], [-38, 28]).slice(1),
        ...curve([-38, 28], [-12, 0], [-38, -28]).slice(1, -1),
      ]),
    ],
  }),
);
// Keep the inversion bubble between the body and the output lead.
const inverted = new Set(['logic_basic.not', 'logic_basic.nand', 'logic_basic.nor']);
glyphs.set('logic_basic.nand', glyphs.get('logic_basic.and'));
glyphs.set('logic_basic.nor', glyphs.get('logic_basic.or'));
glyphs.set('logic_basic.xor', [
  ...glyphs.get('logic_basic.or'),
  line(curve([-46, -28], [-20, 0], [-46, 28])),
]);
glyphs.set('logic_basic.not', [
  outline([
    [-38, -28],
    [38, 0],
    [-38, 28],
  ]),
]);
const functions = new Map([
  ['logic_basic.and', '&'],
  ['logic_basic.nand', '&'],
  ['logic_basic.or', '≥1'],
  ['logic_basic.nor', '≥1'],
  ['logic_basic.xor', '=1'],
  ['logic_basic.not', '1'],
]);
const round = (n) => Math.round(n * 1000) / 1000;
function svgItem(item, attrs = '') {
  const { kind, x, y, r, fill, stroke, points, text, size } = item;
  if (kind === 'text') {
    const turn = item.angle ? ` transform="rotate(${item.angle} ${x} ${y})"` : '';
    return `<text ${attrs} x="${x}" y="${y}"${turn} font-size="${size}" text-anchor="middle" dominant-baseline="central" fill="${fill}" stroke="none">${escape(text)}</text>`;
  }
  if (kind === 'circle')
    return `<circle ${attrs} cx="${x}" cy="${y}" r="${r}" stroke="${stroke}" fill="${fill}"/>`;
  const vertices = item.closed ? points.slice(0, -1) : points;
  return `<path d="M${vertices.map(([a, b]) => round(a) + ' ' + round(b)).join('L')}${item.closed ? 'Z' : ''}" stroke="${stroke}" fill="${fill}"/>`;
}
// Flatten local coordinates only for export. The interactive SVG keeps groups for hit testing.
function transform(item, part) {
  const t = (part.rotation * Math.PI) / 180,
    c = Math.round(Math.cos(t)),
    s = Math.round(Math.sin(t));
  const point = ([x, y]) => [round(part.x + x * c - y * s), round(part.y + y * c + x * s)];
  if (item.points) return { ...item, points: item.points.map(point) };
  const [x, y] = point([item.x, item.y]);
  return { ...item, x, y, angle: (item.angle ?? 0) + part.rotation };
}
const dimensions = new Map(
  Object.entries({
    'passive.capacitor': [28, 15],
    'energy.dc_voltage_source': [38, 20],
    'energy.dc_current_source': [20, 34],
    'connector.terminal': [5, 5],
    'switch_control.spst': [28, 15],
    'analog.opamp': [38, 36],
    'logic_basic.and': [38, 28],
    'logic_basic.or': [38, 31],
    'logic_basic.nand': [50, 28],
    'logic_basic.nor': [50, 31],
    'logic_basic.xor': [46, 31],
    'logic_basic.not': [50, 28],
  }),
);
// Compact only exact base-unit decimals, preserving all significant digits.
// Imported captions, explicit prefixes and simulation inputs remain untouched.
function displayValue(c) {
  const value = c.value ?? c.spice_value;
  const dc =
    c.type === 'energy.dc_voltage_source' && !c.value && /^DC (-?\d+(?:\.\d+)?)$/i.exec(value);
  if (dc) return dc[1] + ' V';
  const parsed = /^(0|[1-9]\d*)(?:\.(\d+))? (Ω|H|F)$/.exec(value);
  if (!parsed || !c.type.startsWith('passive.')) return value;
  const [, whole, fraction = '', unit] = parsed;
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return value;
  const power = Math.floor((digits.length - fraction.length - 1) / 3);
  if (power < -4 || power > 3 || power === 0) return value;
  const point = digits.length - fraction.length - power * 3;
  const tail = digits.slice(point).replace(/0+$/, '');
  const prefix = ['p', 'n', 'µ', 'm', '', 'k', 'M', 'G'][power + 4];
  return digits.slice(0, point) + (tail ? '.' + tail : '') + ' ' + prefix + unit;
}
// Rotating a symbol leaves its bus taps and saved bends in place. Give
// each pad its own path back to its original row outside the body.
function rotatedExit(part, [x, y, h, k], offsetX, offsetY, index, rows, rail) {
  const side = Math.sign(offsetX);
  const slot = part.rotation === 270 || (rail && h) ? index : rows - 1 - index;
  // Facing gates can have only 20 units between pads. Two 8-unit leads
  // leave a visible gap between the 2-unit strokes.
  // A standalone rail has room for separate outgoing and return tracks.
  // Leave the 16-pin converter's short ground tie inside the outgoing track.
  const clearTie = rail && rows === 8;
  const distance = part.gate ? 5 + 3 * slot : (clearTie ? 76 : 30) + 3.5 * slot;
  const gap = (part.gate ? 6 : h ? 2.5 : 4) * (slot + 1);
  const back = rail && !clearTie ? 2.5 * (rows + 1) : 2.5;
  const column = part.x + side * (h ? Math.abs(offsetX) + gap + back : part.w + gap);
  const row = k ? y + k * distance : part.y + h * (part.h + distance);
  const lead = [{ x, y }];
  if (h) lead.push({ x: x + h * (gap + (clearTie ? 50 : 0)), y });
  lead.push({ x: lead.at(-1).x, y: row }, { x: column, y: row });
  return [column, part.y + offsetY, side, 0, lead];
}

export function scene(p, ui, styles = new Map()) {
  const symbols = [],
    traces = [],
    annotations = [];
  const owners = new Map(),
    exits = new Map(),
    gatePads = new Map(),
    points = new Map(),
    routes = [],
    coords = [];
  const blocked = [],
    parts = [],
    labelled = new Map(),
    nets = [];
  const segment = (x, y, u, v) =>
    blocked.push(box((x + u) / 2, (y + v) / 2, Math.abs(x - u) + 2, Math.abs(y - v) + 2));
  const sharedRail = !!sharedRailPin(p.ir.components);
  const bodies = p.ir.components
    .map((c, i) => {
      const part = p.layout.parts[i],
        type = c.type.replace(/^logic\./, 'logic_basic.');
      const style = styles.get(c.id);
      // Generic previews have no registered family, only the requested preset.
      const ieee =
        style?.origin?.system === 'IEEE' ||
        (style?.origin?.system === null && style.origin.compliance === 'legacy-ieee');
      const alternate = ieee && classic.get(type);
      const ps = pins(c),
        glyph = Object.keys(c.package_units ?? {}).length
          ? undefined
          : alternate || glyphs.get(type),
        ic = !glyph,
        gate = type.startsWith('logic_basic.');
      const h = ic ? Math.max(40, Math.ceil(ps.length / 2) * 13 + 10) : 40;
      const vertical = part.rotation % 180 !== 0;
      const rectangular = style?.logic_shape === 'rectangular';
      const zigzag = type === 'passive.resistor' && ieee;
      const body = ic
        ? [rect(78, h)]
        : rectangular
          ? [
              rect(38, 28),
              // The function mark stays upright in the upper half of the body.
              transform(label(0, vertical ? -19 : -14, functions.get(type), 16), {
                x: 0,
                y: 0,
                rotation: -part.rotation,
              }),
            ]
          : zigzag
            ? [
                line([
                  [-28, 0],
                  [-24, 0],
                  [-20, -10],
                  [-12, 10],
                  [-4, -10],
                  [4, 10],
                  [12, -10],
                  [20, 10],
                  [24, 0],
                  [28, 0],
                ]),
              ]
            : [...glyph];
      if (!ic && inverted.has(type)) body.push(circle(44, 0, 6));
      if (type === 'switch_control.spst') {
        if (c.state === 'closed')
          body.splice(
            0,
            body.length,
            line([
              [-28, 0],
              [28, 0],
            ]),
          );
        body.push(circle(-18, 0, 3), circle(18, 0, 3));
      }
      const selected = ui?.selected.has(c.id);
      if (type === 'energy.dc_voltage_source') {
        // Keep polarity clear of the axial diameter, with an upright minus.
        const x = alternate ? 9 : 32;
        const y = alternate ? 0 : -11;
        body.push(
          line([
            [-x - 5, y],
            [-x + 5, y],
          ]),
          line([
            [-x, y - 5],
            [-x, y + 5],
          ]),
          line(
            vertical
              ? [
                  [x, y - 5],
                  [x, y + 5],
                ]
              : [
                  [x - 5, y],
                  [x + 5, y],
                ],
          ),
        );
      }
      const [width, height] = ic
        ? [78, h]
        : alternate && type.startsWith('energy.')
          ? [20, 20]
          : (dimensions.get(type) ?? [28, 10]);
      const w = vertical ? height : width,
        halfHeight = vertical ? width : height;
      const numbered = ic && ps.every(({ name }) => /^\d+$/.test(name));
      // The eighth row is used by 16-pin converters with external bends.
      // Pin-to-pin ties without bends still turn with the package.
      const rail = numbered && sharedRail;
      const canReturn = numbered && (ps.length <= 14 || (rail && ps.length === 16));
      const banked = canReturn && !!p.ir.source?.sequential_ports;
      blocked.push(box(part.x, part.y, 2 * w, 2 * halfHeight));
      parts.push({
        ...part,
        w,
        h: halfHeight,
        vertical,
        banked,
        gate: gate && !ic,
        passive: sharedRail && !ic && type.startsWith('passive.'),
        amplifier: type === 'analog.opamp',
        id: c.id,
        value: displayValue(c) ?? (ic ? c.type : undefined),
      });
      const t = (part.rotation * Math.PI) / 180;
      const bank = numbered ? numberedPins(c, part.pinOrder) : ps;
      const rows = Math.ceil(ps.length / 2);
      const pads = bank
        .map(({ name, net, key, field }, j) => {
          if (!visiblePin(style, field, name)) return null;
          const sign = name === '+' ? -1 : name === '-' ? 1 : j === 0 ? -1 : 1;
          let x = 60 * sign,
            y = 0,
            dx = 28 * sign,
            dy = 0;
          if (ic) {
            const side = bank[j].side ?? (j < rows ? -1 : 1);
            x = 110 * side;
            dx = 78 * side;
            dy = y = bank[j].y ?? (j % rows) * 26 - h + 23;
            body.push(label(58 * side, y, name, 13));
            if (c.value === 'SN74HC74N' && type === 'logic_sequential.d_flip_flop') {
              const role = registerPinLabel(name);
              if (role) body.push(label(26 * side, y, role, 11));
            }
          } else if (gate || type === 'analog.opamp') {
            if (['V_PLUS', 'V_MINUS'].includes(name)) {
              x = dx = 0;
              y = name === 'V_PLUS' ? -60 : 60;
              dy = y * (alternate ? 0.3 : 0.6);
            } else {
              const out = ['OUT', 'Y'].includes(name);
              x = out ? 60 : -60;
              dx = out ? (inverted.has(type) ? 50 : 38) : -38;
              if (!out && !rectangular) {
                // Both XOR inputs cross the auxiliary arc and meet the OR outline.
                if (['logic_basic.or', 'logic_basic.nor', 'logic_basic.xor'].includes(type))
                  dx = -28.25;
              }
              y = dy =
                out || type === 'logic_basic.not' ? 0 : ['A', 'IN_PLUS'].includes(name) ? -14 : 14;
            }
          }
          const a = Math.round(part.x + x * Math.cos(t) - y * Math.sin(t)),
            b = Math.round(part.y + x * Math.sin(t) + y * Math.cos(t));
          const normal = x === 0 ? [0, Math.sign(y)] : [Math.sign(x), 0];
          const owner = parts.at(-1);
          owners.set(key, owner);
          points.set(key, [
            a,
            b,
            Math.round(normal[0] * Math.cos(t) - normal[1] * Math.sin(t)),
            Math.round(normal[0] * Math.sin(t) + normal[1] * Math.cos(t)),
          ]);
          if (part.rotation && (canReturn || (owner.gate && x !== 0))) {
            // Gate pins are named, and can arrive in any object key order.
            const row = owner.gate ? Number(y > 0) : j % rows;
            exits.set(key, rotatedExit(owner, points.get(key), x, y, row, rows, rail));
            if (owner.gate) {
              // Leave room for the rotated lead and its return track.
              const [, , h, k] = points.get(key);
              gatePads.set(a + ',' + b, { x: a + h * 20, y: b + k * 20 });
            }
          }
          coords.push(key);
          segment(
            a,
            b,
            Math.round(part.x + dx * Math.cos(t) - dy * Math.sin(t)),
            Math.round(part.y + dx * Math.sin(t) + dy * Math.cos(t)),
          );
          blocked.push(box(a, b, 10, 10));
          if (net) {
            const location = {
              x: a,
              y: b,
              text: net,
              key,
              side: ic ? points.get(key)[2] : 0,
              compact: owner.passive || banked || (numbered && !!part.rotation),
            };
            const first = labelled.get(net);
            if (!first) {
              labelled.set(net, location);
              nets.push(location);
            } else if (p.ir.source?.sequential_ports || first.compact)
              (first.others ??= []).push(location);
          }
          const lead = line([
            [dx, dy],
            [x, y],
          ]);
          const pad = circle(
            x,
            y,
            net ? 2.5 : 5,
            wire,
            key === ui?.start ? '#e37836' : net ? wire : paper,
          );
          pad.pin = name;
          pad.net = net;
          body.push(lead, pad);
          return pad;
        })
        .filter(Boolean);
      const html = body
        .map((shape) => {
          // Keep ∞ distinct from 8 and the minus sign horizontal on a rotated amplifier.
          const item =
            type === 'analog.opamp' && shape.kind === 'text' && part.rotation
              ? { ...shape, angle: -part.rotation }
              : shape;
          if (!ui) symbols.push(transform(item, part));
          const pin = ui ? pads.indexOf(item) : -1;
          return svgItem(
            selected && item.stroke === ink ? { ...item, stroke: '#e36f20' } : item,
            !ui && item.pin && item.net
              ? `data-pin="${escape(item.pin)}" data-net="${escape(item.net ?? '')}"`
              : pin < 0
                ? ''
                : `data-pin="${coords.length - pads.length + pin}"`,
          );
        })
        .join('');
      let meta = `data-component="${escape(c.id)}" `;
      if (!ic && ps.length === 2) {
        const reverse = ps[0].name === '-' || (type === 'logic_basic.not' && ps[0].name === 'Y');
        const pair = reverse ? [ps[1], ps[0]] : ps;
        meta += `data-net-1="${escape(pair[0].net)}" data-net-2="${escape(pair[1].net)}" `;
        if (pair[0].name === '+') meta += 'data-pin-1="+" data-pin-2="-" ';
      }
      if (type === 'switch_control.spst') meta += `data-switch-state="${escape(c.state)}" `;
      if (type === 'connector.terminal')
        meta += `data-terminal-observation="1" data-net-1="${escape(ps[0].net)}" `;
      if (!ic && gate)
        meta += `data-logic-shape="${rectangular ? 'rectangular' : 'distinctive-shape'}" `;
      return (
        '<g ' +
        (ui ? 'data-part="' + i + '" ' : meta) +
        'transform="translate(' +
        part.x +
        ' ' +
        part.y +
        ') rotate(' +
        part.rotation +
        ')" stroke="' +
        (selected ? '#e36f20' : '#24455a') +
        '" fill="white">' +
        html +
        '</g>'
      );
    })
    .join('');
  for (const { id, x, y } of p.layout.junctions) points.set(id, [x, y, 0, 0]);
  const pinLabels = new Map(nets.map((n) => [n.key, n]));
  const ahead = ([x, y, h, k], bend) =>
    (bend.y === y && (bend.x - x) * h > 0) || (bend.x === x && (bend.y - y) * k > 0);
  const endpoint = (key, peer, bends, at) => {
    const pad = points.get(key);
    const part = owners.get(key);
    const bend = bends.at(at);
    // A rotated rail resistor still needs to approach its fixed tap
    // vertically. A half turn sends the two leads around opposite sides.
    if (part?.passive && bend?.x === part.x && Math.abs(bend.y - part.y) >= 80) {
      const [x, y, h, k] = pad;
      const side = Math.sign(bend.y - part.y);
      if (k === side) return pad;
      const column = h ? x + h * 8 : x + side * 38;
      const row = part.y + side * 80;
      const lead = [
        { x, y },
        { x: x + h * 8, y: y + k * 8 },
      ];
      if (k) lead.push({ x: column, y: y + k * 8 });
      lead.push({ x: column, y: row });
      return [part.x, row, 0, side, lead];
    }
    if (!exits.has(key)) return pad;
    if (!bend && owners.has(peer) && !part.banked && (!part.gate || part === owners.get(peer)))
      return pad;
    if (part.gate) {
      // Facing gates and a shared elbow need no detour.
      const [x, y, h, k] = pad;
      const [u, v, r, s] = points.get(peer);
      if (x === u && s === -k && (v - y) * k > 0 && bends.every((m) => m.x === x)) return pad;
      if (y === v && r === -h && (u - x) * h > 0 && bends.every((m) => m.y === y)) return pad;
    }
    const exit = exits.get(key);
    if (bend && ahead(pad, bend)) {
      if (!part.gate || (bends.length === 1 && ahead(points.get(peer), bend))) return pad;
      // Use the manual lead as the first turn of the return track. Routing
      // through it a second time would reverse the wire across the gate.
      const [column, row, side, , lead] = exit;
      const turn = lead.at(-1);
      const prefix = pad[2]
        ? [lead[0], bend, { x: bend.x, y: turn.y }, turn]
        : [lead[0], bend, { x: column, y: bend.y }];
      return [column, row, side, 0, prefix, 1];
    }
    // On dense sequential sheets all package pads can be vertical. If no
    // pad leaves room for a caption, try the actual horizontal wire exit.
    const net = pinLabels.get(key);
    if (net?.compact) {
      const [x, y, side] = exit;
      (net.others ??= []).push({ x, y, side });
    }
    return exit;
  };
  const displayBend = (m) => gatePads.get(m.x + ',' + m.y) ?? m;
  // A gate can rotate onto an existing elbow. Clear the occupied point
  // only in this view and keep its neighbouring bends in both directions.
  function avoidPad(m, i, bends) {
    const q = displayBend(m);
    if (q === m) return m;
    const turn = (n) => {
      if (q.x !== m.x && n?.x === m.x) return [{ x: q.x, y: n.y }];
      if (q.y !== m.y && n?.y === m.y) return [{ x: n.x, y: q.y }];
      return [];
    };
    return [...turn(bends[i - 1]), q, ...turn(bends[i + 1])];
  }
  const lines = p.layout.wires
    .map(({ a, b, bends }, i) => {
      if (!points.has(a) || !points.has(b)) {
        routes.push([]);
        return '';
      }
      if (gatePads.size) bends = bends.flatMap(avoidPad);
      const [x, y, h, k, start = [], first = 0] = endpoint(a, b, bends, 0),
        [u, v, r, s, end = [], last = 0] = endpoint(b, a, bends, -1);
      if (first || last) bends = bends.slice(first, bends.length - last);
      const route = [...start, { x, y }];
      const add = (x, y) => {
        if (route.at(-1).x !== x || route.at(-1).y !== y) route.push({ x, y });
      };
      if (bends.length) {
        for (const m of bends) {
          add(m.x, route.at(-1).y);
          add(m.x, m.y);
        }
        if (
          (owners.get(b)?.banked || owners.get(b)?.gate || exits.has(b)) &&
          (bends.at(-1).x - u) * r > 0
        )
          add(bends.at(-1).x, v);
        else add(u, route.at(-1).y);
      } else if ((x === u || y === v) && (!owners.has(a) || !owners.has(b))) {
        add(u, v);
      } else if (h && r === -h && y === v && (u - x) * h > 0) {
        add(u, v);
      } else if (k && s === -k && x === u && (v - y) * k > 0) {
        add(u, v);
      } else if (h && h === r && x === u) {
        const column = x + h * (Math.abs(y - v) <= 26 ? 48 : 78);
        add(column, y);
        add(column, v);
      } else if (h && h === -r && (u - x) * h < 0 && owners.get(a) === owners.get(b)) {
        // Wrap around the body, never through the chip.
        const part = owners.get(a);
        const row = part.y + (y + v > 2 * part.y ? 1 : -1) * (part.h + 65);
        add(x + h * 90, y);
        add(x + h * 90, row);
        add(u + r * 90, row);
        add(u + r * 90, v);
      } else if (h && s && (u - x) * h > 0 && (y - v) * s > 0) {
        add(u, y);
      } else if (k && r && (v - y) * k > 0 && (x - u) * r > 0) {
        add(x, v);
      } else if (k && k === s && x !== u) {
        const row = (k > 0 ? Math.max(y, v) : Math.min(y, v)) + 70 * k;
        add(x, row);
        add(u, row);
      } else if (h * r === -1 && (u - x) * h > 30) {
        // Keep a shared trunk centred on the original gate pads while the
        // return tracks still leave room for it between the two symbols.
        const tap = (key, col, side) =>
          owners.get(key)?.gate ? Math.round(owners.get(key).x + 60 * side) : col;
        const center = (tap(a, x, h) + tap(b, u, r)) / 2;
        const column = (center - x) * h > 0 && (center - u) * r > 0 ? center : (x + u) / 2;
        add(column, y);
        add(column, v);
      } else if (k * s === -1 && (v - y) * k > 30) {
        add(x, (y + v) / 2);
        add(u, (y + v) / 2);
      } else if (h || r) {
        const lead = 20 + 10 * (i % 3);
        const row =
          Math.abs(y - v) < 80
            ? Math.min(y, v) - (h > 0 ? -1 : 1) * (90 + 10 * (i % 4))
            : (y + v) / 2;
        add(x + h * lead, y);
        add(x + h * lead, row);
        add(u + r * lead, row);
        add(u + r * lead, v);
      } else {
        const column = Math.min(x, u) - 135;
        add(x, y + k * 18);
        add(column, y + k * 18);
        add(column, v + s * 18);
        add(u, v + s * 18);
      }
      add(u, v);
      for (const point of end.toReversed()) add(point.x, point.y);
      routes.push(route);
      if (!ui && route.length > 1)
        traces.push(
          line(
            route.map(({ x, y }) => [x, y]),
            wire,
          ),
        );
      for (let j = 1; j < route.length; j++)
        segment(route[j - 1].x, route[j - 1].y, route[j].x, route[j].y);
      const d = 'M' + route.map((pt) => pt.x + ' ' + pt.y).join('L');
      return (
        '<g fill="none" stroke="' +
        (ui?.wire === i ? '#e36f20' : '#08796b') +
        '">' +
        '<path d="' +
        d +
        '"/>' +
        (ui
          ? '<path data-wire="' + i + '" stroke="transparent" stroke-width="9" d="' + d + '"/>'
          : '') +
        '</g>'
      );
    })
    .join('');
  const dots = branchDots(p.layout.wires, routes, owners)
    .map(({ x, y }) => {
      if (!ui) annotations.push(circle(x, y, 3, 'none', '#072e34'));
      return '<circle pointer-events="none" cx="' + x + '" cy="' + y + '" r="3" fill="#072e34"/>';
    })
    .join('');
  const junctions = p.layout.junctions
    .map(({ id, x, y }) => {
      blocked.push(box(x, y, 10, 10));
      coords.push(id);
      if (!ui) annotations.push(circle(x, y, 5, 'none', wire));
      return (
        '<circle ' +
        (ui ? 'data-pin="' + (coords.length - 1) + '" ' : '') +
        'cx="' +
        x +
        '" cy="' +
        y +
        '" r="5" fill="' +
        (ui?.start === id ? '#e37836' : '#08796b') +
        '"/>'
      );
    })
    .join('');
  const handles = (p.layout.wires[ui?.wire]?.bends ?? [])
    .map(displayBend)
    .map(
      ({ x, y }, i) =>
        '<rect data-bend="' +
        i +
        '" x="' +
        (x - 5) +
        '" y="' +
        (y - 5) +
        '" width="10" height="10" fill="#e36f20" stroke="white"/>',
    )
    .join('');
  // Reserve the pin row for unconnected stubs before positioning wire labels.
  // Keep local feedback labels between the two pads they describe.
  const attached = new Set();
  for (const [i, { a, b }] of p.layout.wires.entries()) {
    const start = points.get(a),
      end = points.get(b);
    if (!start || !end) continue;
    attached.add(a).add(b);
    if (
      start[0] !== end[0] ||
      Math.abs(start[1] - end[1]) !== 26 ||
      owners.get(a) !== owners.get(b)
    )
      continue;
    const n = pinLabels.get(a) ?? pinLabels.get(b);
    if (n && routes[i]?.length === 4) n.direction = Math.sign(start[1] + end[1] - 2 * n.y);
  }
  const stub = (n) => ((n.side || n.compact) && !attached.has(n.key) ? 1 : 0);
  nets.sort((a, b) => stub(b) - stub(a));
  const captions = arrange(parts, nets, blocked)
    .map(({ x, y, text, size, role, index, angle }) => {
      const attrs = ui && role ? `data-label="${role}" data-index="${index}"` : '';
      const item = label(x, y, text, size, role ? '#16384b' : wire);
      if (angle) item.angle = angle;
      if (!ui) annotations.push(item);
      return svgItem(item, attrs);
    })
    .join('');
  return {
    html: lines + bodies + dots + junctions + captions + handles,
    coords,
    routes,
    blocked,
    items: [...traces, ...symbols, ...annotations],
  };
}
export function bounds(p, view = scene(p)) {
  if (!view.blocked.length) return [0, 0, 920, 480];
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const rect of view.blocked) {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  const width = Math.max(360, right - left + 64);
  return [(left + right - width) / 2, top - 32, width, bottom - top + 88 + (view.extraHeight ?? 0)];
}
function footer([x, y, w, h]) {
  return label(x + w / 2, y + h - 17, 'Draft: symbols pending verification', 12, '#935418');
}
export function drawing(p, view = scene(p)) {
  const frame = bounds(p, view);
  const [x, y, width, height] = frame;
  return {
    width,
    height,
    items: [...view.items, footer(frame)].map((item) =>
      transform(item, { x: -x, y: -y, rotation: 0 }),
    ),
  };
}
export function snapshot(p, view = scene(p)) {
  const frame = bounds(p, view);
  return embedFonts(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
      frame.join(' ') +
      '" font-family="JetBrains Maple Mono, monospace" font-size="14" stroke-width="2">' +
      view.html +
      svgItem(footer(frame)) +
      '</svg>',
  );
}

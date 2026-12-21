import { arrange, box } from './labels.js';
import { embedFonts } from './fonts/index.js';
import { pins } from './model.js';
const escape = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const label = (x, y, text, color = '#16384b') =>
  '<text x="' +
  x +
  '" y="' +
  y +
  '" text-anchor="middle" fill="' +
  color +
  '" stroke="none">' +
  escape(text) +
  '</text>';
const path = (d) => '<path d="' + d + '"/>';
const circle = '<circle r="20"/>';
const glyphs = new Map(
  Object.entries({
    'passive.resistor': path('M-28 -10h56v20h-56z'),
    'passive.inductor': path('M-28 0a7 9 0 0 1 14 0a7 9 0 0 1 14 0a7 9 0 0 1 14 0a7 9 0 0 1 14 0'),
    'passive.capacitor': path('M-28 0h23m0 -15v30m10 0v-30m0 15h23'),
    'energy.dc_voltage_source': circle + path('M-28 0h8m40 0h8M-14 0h10m-5 -5v10M4 0h10'),
    'energy.dc_current_source': circle + path('M-28 0h8m40 0h8M-12 0h24l-7 -5m0 10l7 -5'),
    'connector.terminal': '<circle r="5"/>' + path('M-28 0H-5'),
    'switch_control.spst': path('M-28 0h10m36 0h10'),
    'analog.opamp': path('M-38 -36L38 0L-38 36Z') + label(-27, -9, '+') + label(-27, 19, '−'),
    'logic_basic.and': path('M-38 -28H8a30 28 0 0 1 0 56h-46z'),
    'logic_basic.or': path('M-38 -28Q15 -32 38 0Q15 32 -38 28Q-12 0 -38 -28Z'),
  }),
);
const dimensions = new Map(
  Object.entries({
    'passive.capacitor': [28, 15],
    'energy.dc_voltage_source': [20, 20],
    'energy.dc_current_source': [20, 20],
    'connector.terminal': [5, 5],
    'switch_control.spst': [28, 15],
    'analog.opamp': [38, 36],
    'logic_basic.and': [38, 28],
    'logic_basic.or': [38, 31],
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
export function scene(p, ui) {
  const points = new Map(),
    routes = [],
    coords = [],
    dot = new Map();
  const blocked = [],
    parts = [],
    nets = [];
  const segment = (x, y, u, v) =>
    blocked.push(box((x + u) / 2, (y + v) / 2, Math.abs(x - u) + 2, Math.abs(y - v) + 2));
  const bodies = p.ir.components
    .map((c, i) => {
      const part = p.layout.parts[i],
        type = c.type.replace(/^logic\./, 'logic_basic.');
      const ps = pins(c),
        glyph = glyphs.get(type),
        ic = !glyph,
        gate = type.startsWith('logic_basic.');
      const h = ic ? Math.max(40, Math.ceil(ps.length / 2) * 13 + 10) : 40;
      let body = ic ? '<rect x="-78" y="-' + h + '" width="156" height="' + h * 2 + '"/>' : glyph;
      if (type === 'switch_control.spst')
        body += path(c.state === 'closed' ? 'M-18 0H18' : 'M-18 0L16 -14');
      const selected = ui?.selected.has(c.id);
      const vertical = part.rotation % 180 !== 0;
      if (vertical && type === 'energy.dc_voltage_source')
        body = circle + path('M-28 0h8m40 0h8M-14 0h10m-5 -5v10M9 -5v10');
      const [width, height] = ic ? [78, h] : (dimensions.get(type) ?? [28, 10]);
      const w = vertical ? height : width,
        halfHeight = vertical ? width : height;
      blocked.push(box(part.x, part.y, 2 * w, 2 * halfHeight));
      parts.push({
        ...part,
        w,
        h: halfHeight,
        vertical,
        id: c.id,
        value: displayValue(c) ?? (ic ? c.type : undefined),
      });
      const t = (part.rotation * Math.PI) / 180;
      const pads = ps
        .map(({ name, net, key }, j) => {
          const sign = name === '+' ? -1 : name === '-' ? 1 : j === 0 ? -1 : 1;
          let x = 60 * sign,
            y = 0,
            dx = 28 * sign,
            dy = 0;
          if (ic) {
            const m = Math.ceil(ps.length / 2),
              side = j < m ? -1 : 1;
            x = 110 * side;
            dx = 78 * side;
            dy = y = (j % m) * 26 - h + 22;
            body += label(55 * side, y + 4, name);
          } else if (gate || type === 'analog.opamp') {
            if (['V_PLUS', 'V_MINUS'].includes(name)) {
              x = dx = 0;
              y = name === 'V_PLUS' ? -60 : 60;
              dy = y * 0.3;
            } else {
              const out = ['OUT', 'Y'].includes(name);
              x = out ? 60 : -60;
              dx = out ? 38 : type.endsWith('.or') ? -28 : -38;
              y = dy = out ? 0 : ['A', 'IN_PLUS'].includes(name) ? -14 : 14;
            }
          }
          const a = Math.round(part.x + x * Math.cos(t) - y * Math.sin(t)),
            b = Math.round(part.y + x * Math.sin(t) + y * Math.cos(t));
          const normal = x === 0 ? [0, Math.sign(y)] : [Math.sign(x), 0];
          points.set(key, [
            a,
            b,
            Math.round(normal[0] * Math.cos(t) - normal[1] * Math.sin(t)),
            Math.round(normal[0] * Math.sin(t) + normal[1] * Math.cos(t)),
          ]);
          coords.push(key);
          segment(
            a,
            b,
            Math.round(part.x + dx * Math.cos(t) - dy * Math.sin(t)),
            Math.round(part.y + dx * Math.sin(t) + dy * Math.cos(t)),
          );
          blocked.push(box(a, b, 10, 10));
          if (net && !nets.some((n) => n.text === net)) nets.push({ x: a, y: b, text: net });
          const fill = key === ui?.start ? '#e37836' : net ? '#08796b' : 'white';
          return (
            path('M' + dx + ' ' + dy + 'L' + x + ' ' + y) +
            '<circle ' +
            (ui ? 'data-pin="' + (coords.length - 1) + '" ' : '') +
            'cx="' +
            x +
            '" cy="' +
            y +
            '" r="' +
            (net ? 2.5 : 5) +
            '" stroke="#08796b" fill="' +
            fill +
            '"/>'
          );
        })
        .join('');
      return (
        '<g ' +
        (ui ? 'data-part="' + i + '" ' : '') +
        'transform="translate(' +
        part.x +
        ' ' +
        part.y +
        ') rotate(' +
        part.rotation +
        ')" stroke="' +
        (selected ? '#e36f20' : '#24455a') +
        '" fill="white">' +
        body +
        pads +
        '</g>'
      );
    })
    .join('');
  for (const { id, x, y } of p.layout.junctions) points.set(id, [x, y, 0, 0]);
  const lines = p.layout.wires
    .map(({ a, b, bends }, i) => {
      const [x, y, h, k] = points.get(a),
        [u, v, r, s] = points.get(b);
      dot.set(a, (dot.get(a) || 0) + 1);
      dot.set(b, (dot.get(b) || 0) + 1);
      const route = [{ x, y }];
      const add = (x, y) => {
        if (route.at(-1).x !== x || route.at(-1).y !== y) route.push({ x, y });
      };
      if (bends.length) {
        for (const m of bends) {
          add(m.x, route.at(-1).y);
          add(m.x, m.y);
        }
        add(u, route.at(-1).y);
      } else if (h && s && (u - x) * h > 0 && (y - v) * s > 0) {
        add(u, y);
      } else if (k && r && (v - y) * k > 0 && (x - u) * r > 0) {
        add(x, v);
      } else if (k && k === s && x !== u) {
        const row = (k > 0 ? Math.max(y, v) : Math.min(y, v)) + 70 * k;
        add(x, row);
        add(u, row);
      } else if (h * r === -1 && (u - x) * h > 30) {
        add((x + u) / 2, y);
        add((x + u) / 2, v);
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
      routes.push(route);
      for (let j = 1; j < route.length; j++)
        segment(route[j - 1].x, route[j - 1].y, route[j].x, route[j].y);
      const d = 'M' + route.map((pt) => pt.x + ' ' + pt.y).join('L');
      return (
        '<g fill="none" stroke="' +
        (ui?.wire === i ? '#e36f20' : '#08796b') +
        '">' +
        path(d) +
        (ui
          ? '<path data-wire="' + i + '" stroke="transparent" stroke-width="9" d="' + d + '"/>'
          : '') +
        '</g>'
      );
    })
    .join('');
  const dots = [...dot]
    .filter(([, count]) => count > 1)
    .map(([key]) => {
      const [x, y] = points.get(key);
      return '<circle pointer-events="none" cx="' + x + '" cy="' + y + '" r="3" fill="#072e34"/>';
    })
    .join('');
  const junctions = p.layout.junctions
    .map(({ id, x, y }) => {
      blocked.push(box(x, y, 10, 10));
      coords.push(id);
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
  const captions = arrange(parts, nets, blocked)
    .map(({ x, y, text, size, role, index }) => {
      const attrs = ui && role ? `data-label="${role}" data-index="${index}"` : '';
      const color = role ? '#16384b' : '#08796b';
      return `<text ${attrs} x="${x}" y="${y}" font-size="${size}" text-anchor="middle" dominant-baseline="central" fill="${color}" stroke="none">${escape(text)}</text>`;
    })
    .join('');
  return { html: lines + bodies + dots + junctions + captions + handles, coords, routes, blocked };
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
  return [(left + right - width) / 2, top - 32, width, bottom - top + 88];
}
export function snapshot(p) {
  const view = scene(p);
  const box = bounds(p, view);
  return embedFonts(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
      box.join(' ') +
      '" font-family="JetBrains Maple Mono, monospace" font-size="14" stroke-width="2">' +
      view.html +
      label(
        box[0] + box[2] / 2,
        box[1] + box[3] - 12,
        'Draft: symbols pending verification',
        '#935418',
      ) +
      '</svg>',
  );
}

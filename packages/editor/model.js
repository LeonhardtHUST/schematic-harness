import { packageTemplates, registerTemplate } from '../logic-devices/sn74hc.js';
import { multiStage } from './stages.js';
const empty = (keys) => Object.fromEntries(keys.split(' ').map((k) => [k, null]));
function chip(type, value, device_kind, signals, power, units) {
  return {
    type,
    value,
    device_kind,
    device_class: 'independently_powered_ic',
    terminals: empty(signals),
    power_terminals: empty(power),
    required_supply_pins: power.split(' '),
    ...(units ? { package_units: units } : {}),
  };
}
const simple = (type, pins = '1 2') => ({ type, terminals: empty(pins) });
const gate = (label) => [
  'U',
  label,
  {
    ...simple('logic_basic.' + label.toLowerCase(), label === 'NOT' ? 'A Y' : 'A B Y'),
    device_class: 'logic_gate',
  },
];
// Keep the original palette indices for saved drag data.
const [nandPackage, ...additionalPackages] = packageTemplates().map((part) => [
  'U',
  part.value,
  part,
]);
export const devices = [
  ['R', '电阻', simple('passive.resistor')],
  ['C', '电容', simple('passive.capacitor')],
  ['L', '电感', simple('passive.inductor')],
  ['V', '直流电压源', simple('energy.dc_voltage_source')],
  ['I', '直流电流源', simple('energy.dc_current_source')],
  ['S', '开关', { ...simple('switch_control.spst'), state: 'open' }],
  ['J', '端子', simple('connector.terminal', '1')],
  ['U', '运放', chip('analog.opamp', 'OP', 'opamp', 'IN_PLUS IN_MINUS OUT', 'V_PLUS V_MINUS')],
  gate('AND'),
  gate('OR'),
  nandPackage,
  [
    'U',
    'LM393P',
    chip('analog.comparator', 'LM393P', 'oc_comparator', '1 2 3 5 6 7', '4 8', {
      A: { IN_PLUS: '3', IN_MINUS: '2', OUT: '1' },
      B: { IN_PLUS: '5', IN_MINUS: '6', OUT: '7' },
    }),
  ],
  [
    'U',
    'ADS8681W',
    {
      ...chip('mixed_signal.adc', 'ADS8681W', 'adc', '2 4 5 6 7 8 9 10 11 12 13', '1 3 14 15 16'),
      terminal_roles: {
        1: 'AGND',
        2: 'VREF',
        3: 'REFGND',
        4: 'REFCAP',
        14: 'DVDD',
        15: 'DGND',
        16: 'AVDD',
      },
    },
  ],
  ...['XOR', 'NOT', 'NAND', 'NOR'].map(gate),
  ...additionalPackages,
  ['U', 'SN74HC74N', registerTemplate()],
];
const fields = ['terminals', 'power_terminals', 'power_unit_connections'];
export function pins(c) {
  return fields.flatMap((field) =>
    Object.keys(c[field] ?? {}).map((name) => ({
      key: JSON.stringify([c.id, field, name]),
      name,
      field,
      table: c[field],
      net: c[field][name],
    })),
  );
}
// Generated logic diagrams have one derived observation per named net.
export function logicWires(components) {
  const groups = new Map();
  for (const chip of components) {
    for (const { net, name } of pins(chip)) {
      if (!net) continue;
      if (!groups.has(net)) groups.set(net, []);
      groups.get(net).push(chip.id + '.' + name);
    }
  }
  return [...groups].map(([net, refs], i) => ({
    id: 'w' + (i + 1),
    pins: refs,
    net_labels: [net],
  }));
}

// Update derived data only when it still matches the untouched diagram.
// Never regenerate evidence from a Reader, crossings or manual observations.
function onLogicEdit(ir) {
  if (
    ir.read_status !== 'born-digital' ||
    ir.source?.kind !== 'generated' ||
    !ir.source.logic_units ||
    Object.hasOwn(ir.provenance ?? {}, 'reader') ||
    ir.uncertainties?.length ||
    ir.observations?.crossings?.length ||
    JSON.stringify(ir.observations?.wires) !== JSON.stringify(logicWires(ir.components))
  )
    return;
  return () => {
    ir.source.logic_units = {};
    ir.observations.wires = logicWires(ir.components);
  };
}
export function visiblePin(style, field, name) {
  return (
    (style?.supply_pins_rendered !== false || field === 'terminals') &&
    (style?.reference_voltage_pins_rendered !== false || name !== '2')
  );
}
export function index(p, styles) {
  const all = new Map();
  for (const c of p.ir.components) {
    const style = styles?.get(c.id);
    for (const t of pins(c)) if (visiblePin(style, t.field, t.name)) all.set(t.key, t);
  }
  for (const point of p.layout.junctions)
    all.set(point.id, { key: point.id, net: point.net, table: point, name: 'net', junction: true });
  return all;
}
const validPoint = (p) => [p?.x, p?.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1e6);
// A simple series loop has exactly two declared ends per net. Walk the
// existing terminal map without adding nodes, or leave the generic grid alone.
function loopPositions(components) {
  const source = components.find((c) => c.type === 'energy.dc_voltage_source');
  if (!source || components.length < 3 || components.length > 8) return;
  const remaining = new Set(components);
  remaining.delete(source);
  if ([...remaining].some((c) => !/^passive\.(resistor|capacitor|inductor)$/.test(c.type))) return;
  const positions = new Map([[source.id, { x: 180, y: 310, rotation: 90 }]]);
  let net = source.terminals?.[1],
    step = 0;
  const end = source.terminals?.[2];
  if (!net || !end) return;
  const seen = new Set([end]);
  while (remaining.size) {
    if (!net || seen.has(net)) return;
    seen.add(net);
    const matches = [...remaining].filter((c) => Object.values(c.terminals).includes(net));
    if (matches.length !== 1) return;
    const [part] = matches;
    remaining.delete(part);
    const reverse = part.terminals[2] === net;
    net = part.terminals[reverse ? 1 : 2];
    const vertical = !remaining.size;
    positions.set(part.id, {
      x: 180 + 220 * ++step,
      y: vertical ? 310 : 180,
      rotation: (vertical ? 90 : 0) + (reverse ? 180 : 0),
    });
  }
  if (net === end) return positions;
}

// Pin positions in the unrotated package coordinate system. Include the
// separately declared power pins before splitting the two banks.
export function numberedPins(c, order) {
  const list = pins(c).sort((a, b) => Number(a.name) - Number(b.name));
  if (validOrder(c, order)) list.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  const rows = Math.ceil(list.length / 2);
  const h = Math.max(40, rows * 13 + 10);
  return list.map((pin, i) => {
    const side = i < rows ? -1 : 1;
    const row = side < 0 ? i : list.length - 1 - i;
    return { ...pin, side, x: 110 * side, y: row * 26 - h + 23 };
  });
}

function validOrder(c, order) {
  if (!Array.isArray(order)) return false;
  const list = pins(c);
  const names = new Set(list.map((t) => t.name));
  return (
    list.length > 2 &&
    list.length === order.length &&
    Array.from(order).every((n) => typeof n === 'string' && /^\d+$/.test(n) && names.delete(n))
  );
}

// A package symbol is not a footprint. Pack equal-net groups into contiguous
// slots while minimizing how many pins switch banks. Keep corner supply pins
// anchored and fall back to physical order if the groups cannot fit.
function pinOrder(c) {
  const pads = numberedPins(c);
  if (pads.length < 4 || pads.length > 128 || !pads.every((p) => /^\d+$/.test(p.name))) return;
  const rows = Math.ceil(pads.length / 2),
    groups = new Map();
  for (const [i, p] of pads.entries()) {
    const key = p.net || p;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...p, i });
  }
  if (groups.size === pads.length) return;
  const corner = (t) =>
    t.field !== 'terminals' && [0, rows - 1, rows, pads.length - 1].includes(t.i);
  let choices = new Map([[0, { cost: 0, banks: [[], []] }]]);
  let used = 0;
  for (const group of groups.values()) {
    const next = new Map();
    for (const [count, { cost, banks }] of choices) {
      for (const side of [0, 1]) {
        const moved = group.filter((t) => Number(t.i >= rows) !== side);
        const left = count + (side === 0 ? group.length : 0);
        const score = cost + moved.length;
        if (
          left > rows ||
          used + group.length - left > pads.length - rows ||
          moved.some(corner) ||
          score >= (next.get(left)?.cost ?? Infinity)
        )
          continue;
        const assigned = banks.slice();
        assigned[side] = [...banks[side], group];
        next.set(left, { cost: score, banks: assigned });
      }
    }
    choices = next;
    used += group.length;
  }
  const best = choices.get(rows);
  if (!best) return;
  const rank = (group) => {
    const pin = group.find(corner);
    if (!pin) return group[0].i;
    return pin.i === 0 || pin.i === rows ? -1 : pads.length;
  };
  const result = best.banks.flatMap((bank) => bank.sort((a, b) => rank(a) - rank(b)).flat());
  if (result.some((p, i) => corner(p) && p.i !== i)) return;
  return result.map((p) => p.name);
}

// Recognize a feedback branch by its endpoint nets, independent of the
// order, identifiers, and polarity of the two-terminal components.
function feedbackLayout(amp, passives) {
  const terminals = pins(amp);
  const out = terminals.find((t) => t.name === 'OUT');
  if (!out?.net) return;
  const bridges = [];
  for (const input of terminals.filter((t) => ['IN_MINUS', 'IN_PLUS'].includes(t.name))) {
    if (!input.net || input.net === out.net) continue;
    for (const c of passives) {
      const ends = pins(c);
      const left = ends.find((t) => t.net === input.net);
      const right = ends.find((t) => t.net === out.net);
      if (left && right) bridges.push({ input, c, left, right });
    }
  }
  if (bridges.length !== 1 || passives.length > 2) return;
  const { input, c, left, right } = bridges[0];
  const side = input.name === 'IN_MINUS' ? 1 : -1;
  const x = 360,
    y = 200,
    row = y + side * 136,
    tap = { x: x - 108, y: y + side * 14 };
  const parts = [
    { id: amp.id, x, y },
    { id: c.id, x, y: row, rotation: left.name === '1' ? 0 : 180 },
  ];
  const junctions = [],
    wires = [{ a: out.key, b: right.key, bends: [{ x: x + 108, y: row }] }];
  const branch = passives.find((part) => part !== c);
  if (branch) {
    const linked = pins(branch).filter((pin) => pin.net === input.net);
    if (linked.length !== 1) return;
    const pin = linked[0];
    parts.push({ id: branch.id, x: tap.x - 108, y: tap.y, rotation: pin.name === '2' ? 0 : 180 });
    const id = 'j1';
    junctions.push({ id, ...tap, net: input.net });
    wires.push(
      { a: input.key, b: id },
      { a: pin.key, b: id },
      { a: id, b: left.key, bends: [{ x: tap.x, y: row }] },
    );
  } else {
    wires.push({ a: input.key, b: left.key, bends: [{ x: tap.x, y: row }] });
  }
  return { parts, wires, junctions };
}

// When a passive rail also meets a package pin, both ends match. Detect
// that topology even after the user moves or rotates a saved diagram.
export function sharedRailPin(components) {
  if (components.length < 3) return;
  const active = components.filter((c) => !c.type.startsWith('passive.'));
  if (active.length !== 1) return;
  const [chip] = active;
  const pads = pins(chip);
  if (pads.length <= 2 || !pads.every((p) => /^\d+$/.test(p.name))) return;
  const shared = pads.filter(
    (p) =>
      p.net &&
      components.every(
        (c) => c === chip || c.terminals?.[1] === p.net || c.terminals?.[2] === p.net,
      ),
  );
  if (shared.length === 1) return shared[0].key;
}

// Give passives sharing one rail a straight bus above the package.
// Walk outwards from the highest tap on each side, so a lower tap never
// has to cross a neighbouring vertical lead.
function railLayout(chip, passives, supplyKey) {
  const order = supplyKey && pinOrder(chip);
  const pads = numberedPins(chip, order);
  if (!pads.every((t) => /^\d+$/.test(t.name))) return;
  const supply = pads.find((p) => p.key === supplyKey);
  const taps = [];
  for (const c of passives) {
    const ends = pins(c);
    const matches = ends.flatMap((pin) =>
      pads.filter((p) => p !== supply && p.net === pin.net).map((p) => ({ pin, p })),
    );
    if (matches.length !== 1) return;
    const { pin, p } = matches[0];
    const rail = ends.find((t) => t !== pin);
    if (taps.length && rail.net !== taps[0].rail.net) return;
    taps.push({ c, p, rail, pin });
  }
  if (new Set(taps.map((t) => t.p.key)).size !== taps.length) return;
  const x = 320,
    y = 320;
  const top = y - Math.ceil(pads.length / 2) * 13 - 154;
  const parts = [{ id: chip.id, x, y, pinOrder: order }],
    wires = [];
  const lanes = new Map();
  taps.sort((a, b) => a.p.y - b.p.y);
  for (const { c, p, pin, rail } of taps) {
    const lane = lanes.get(p.side) ?? 0;
    lanes.set(p.side, lane + 1);
    const column = x + p.x + p.side * (supply ? 196 + 188 * lane : 124 + 128 * lane);
    parts.push({ id: c.id, x: column, y: top + 60, rotation: rail.name === '1' ? 90 : 270 });
    wires.push({ a: p.key, b: pin.key, bends: [{ x: column, y: y + p.y }] });
  }
  const columns = new Map(parts.map((p) => [p.id, p.x]));
  const bus = (tap) => ({ x: columns.get(tap.c.id), y: top - 40 });
  if (supply) {
    // Both wires follow the same lead up to the tee. Hiding the package
    // pin removes its branch and the tee, leaving the passive pair intact.
    const column = x + supply.x + supply.side * 72;
    const nearest = taps.find((t) => t.p.side === supply.side) ?? taps[0];
    wires.push({
      a: supply.key,
      b: nearest.rail.key,
      bends: [{ x: column, y: y + supply.y }, { x: column, y: top - 40 }, bus(nearest)],
    });
  }
  taps.sort((a, b) => columns.get(a.c.id) - columns.get(b.c.id));
  for (let i = 1; i < taps.length; i++) {
    const previous = taps[i - 1],
      next = taps[i];
    const column = columns.get(next.c.id);
    const bends = supply ? [bus(previous), bus(next)] : [{ x: column, y: top }];
    wires.push({ a: previous.rail.key, b: next.rail.key, bends });
  }
  return { parts, wires, junctions: [] };
}

function automaticLayout(components) {
  const staged = multiStage(components, pins, numberedPins);
  if (staged) return staged;
  if (components.length === 1) {
    const [c] = components;
    const order = pinOrder(c);
    if (order)
      return { parts: [{ id: c.id, x: 180, y: 180, pinOrder: order }], wires: [], junctions: [] };
    return;
  }
  const loop = loopPositions(components);
  if (loop)
    return { parts: [...loop].map(([id, part]) => ({ id, ...part })), wires: [], junctions: [] };
  const active = components.filter((c) => !c.type.startsWith('passive.'));
  if (active.length !== 1 || components.length < 2) return;
  const [device] = active,
    passives = components.filter((c) => c !== device);
  if (!passives.every((c) => pins(c).length === 2 && c.terminals?.[1] && c.terminals?.[2])) return;
  if (device.type === 'analog.opamp') return feedbackLayout(device, passives);
  if (pins(device).length > 2) return railLayout(device, passives, sharedRailPin(components));
}

export function prepare(project, styles) {
  const p = structuredClone(project);
  let { parts = [], wires = [], junctions = [], version = 1 } = p.layout ?? {};
  if (version !== 1 || !Array.isArray(parts) || !Array.isArray(wires)) throw Error('不支持的布局');
  if (!parts.length && !wires.length && !junctions.length) {
    const initial = automaticLayout(p.ir.components);
    if (initial) ({ parts, wires, junctions } = initial);
  }
  const byId = new Map(parts.filter(validPoint).map((v) => [v.id, v]));
  p.layout = {
    version,
    parts: p.ir.components.map(({ id }, i) => {
      const old = byId.get(id);
      // Manual offsets belong to this view, never to the electrical IR.
      const labels = {};
      for (const key of ['ref', 'value']) {
        const offset = old?.labels?.[key];
        if (validPoint(offset)) labels[key] = { x: offset.x, y: offset.y };
      }
      return {
        id,
        ...(validOrder(p.ir.components[i], old?.pinOrder) ? { pinOrder: old.pinOrder } : {}),
        ...(Object.keys(labels).length ? { labels } : {}),
        x: old?.x ?? 180 + 280 * (i % 3),
        y: old?.y ?? 180 + 320 * Math.floor(i / 3),
        rotation: [90, 180, 270].includes(old?.rotation) ? old.rotation : 0,
      };
    }),
    junctions: [
      ...new Map(
        junctions
          .filter(
            (q) =>
              validPoint(q) &&
              typeof q.id === 'string' &&
              /^j[0-9]+$/.test(q.id) &&
              typeof q.net === 'string' &&
              Object.hasOwn(p.ir.nets, q.net),
          )
          .map(({ id, x, y, net }) => [id, { id, x, y, net }]),
      ).values(),
    ],
    wires: [],
  };
  // IR assigns nets. Untrusted layout data can never introduce a connection.
  // A hidden pin cannot anchor the displayed net. Keep all pins on the
  // component so the remaining pads retain their positions and numbers.
  const all = index(p, styles),
    first = new Map(),
    groups = new Map();
  function root(key) {
    while (groups.has(key)) key = groups.get(key);
    return key;
  }
  for (const { a, b, bends = [] } of wires) {
    const net = all.get(a)?.net;
    if (!net || net !== all.get(b)?.net || a === b) continue;
    p.layout.wires.push({
      a,
      b,
      bends: Array.isArray(bends) ? bends.filter(validPoint).map(({ x, y }) => ({ x, y })) : [],
    });
    if (root(a) !== root(b)) groups.set(root(a), root(b));
  }
  // A layout junction cannot supply its own IR connectivity. Discard floating islands.
  const anchored = new Set([...all.values()].filter((t) => !t.junction).map((t) => root(t.key)));
  p.layout.junctions = p.layout.junctions.filter((j) => anchored.has(root(j.id)));
  p.layout.wires = p.layout.wires.filter((w) => anchored.has(root(w.a)));
  prune(p);
  for (const [key, { net, junction }] of all) {
    if (junction) continue;
    if (!net) continue;
    if (!first.has(net)) first.set(net, key);
    const a = first.get(net);
    if (root(a) !== root(key)) {
      groups.set(root(key), root(a));
      p.layout.wires.push({ a, b: key, bends: [] });
    }
  }
  return p;
}
function next(prefix, used) {
  let i = 1;
  while (used(prefix + i)) i++;
  return prefix + i;
}
export function add(p, [prefix, , template], point) {
  const refresh = onLogicEdit(p.ir);
  const id = next(
    prefix,
    (k) =>
      p.ir.components.some((c) => c.id === k) ||
      (template.device_class === 'logic_gate' && Object.hasOwn(p.ir.nets, k)),
  );
  const c = structuredClone(template);
  for (const { table, name } of pins(c)) table[name] = null;
  p.ir.components.push({ ...c, id });
  p.layout.parts.push({ id, x: point.x, y: point.y, rotation: 0 });
  refresh?.();
  return id;
}
function newNet(p) {
  const name = next('N', (k) => Object.hasOwn(p.ir.nets, k));
  p.ir.nets[name] = { origin: 'author' };
  return name;
}
export function connect(p, a, b, bends = [], merge = false) {
  const all = index(p),
    left = all.get(a),
    right = all.get(b);
  if (!left || !right || a === b) throw Error('请选择两个不同引脚');
  if (p.layout.wires.some((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a)))
    throw Error('已有连线');
  const refresh = onLogicEdit(p.ir);
  const net = left.net || right.net || newNet(p);
  if (left.net && right.net && left.net !== right.net) {
    if (!merge) throw Error('合并网络需要确认');
    if (Object.keys(p.ir.nets[right.net]).some((k) => k !== 'origin'))
      throw Error('目标网络有附加属性，无法安全合并');
    for (const t of all.values()) if (t.net === right.net) t.table[t.name] = net;
    delete p.ir.nets[right.net];
  }
  left.table[left.name] = right.table[right.name] = net;
  p.layout.wires.push({ a, b, bends });
  refresh?.();
}
// Split an existing polyline at its closest point, never at an inferred crossing.
export function branch(p, i, route, pos, start, bends = []) {
  const { a, b } = p.layout.wires[i];
  const all = index(p),
    net = all.get(a).net;
  if (!all.has(start) || !net || (all.get(start).net && all.get(start).net !== net))
    throw Error('跨网络分支需先明确合并网络');
  let distance = Infinity,
    at,
    point;
  for (let k = 1; k < route.length; k++) {
    const before = route[k - 1],
      after = route[k];
    const clamp = (axis) =>
      Math.max(
        Math.min(before[axis], after[axis]),
        Math.min(pos[axis], Math.max(before[axis], after[axis])),
      );
    const x = clamp('x'),
      y = clamp('y'),
      d = Math.hypot(x - pos.x, y - pos.y);
    if (d < distance) {
      at = k;
      point = { x, y };
      distance = d;
    }
  }
  if (!point || [route[0], route.at(-1)].some((v) => v.x === point.x && v.y === point.y))
    throw Error('请选择导线中段');
  const id = next('j', (k) => all.has(k));
  p.layout.junctions.push({ id, ...point, net });
  p.layout.wires.splice(
    i,
    1,
    { a, b: id, bends: route.slice(1, at) },
    { a: id, b, bends: route.slice(at, -1) },
  );
  connect(p, id, start, [...bends].reverse());
}
function prune(p) {
  let changed = true;
  while (changed) {
    const count = new Map();
    for (const { a, b } of p.layout.wires)
      for (const key of [a, b]) count.set(key, (count.get(key) ?? 0) + 1);
    const drop = new Set(
      p.layout.junctions.filter((j) => !j.net || !(count.get(j.id) >= 2)).map((j) => j.id),
    );
    changed = drop.size > 0;
    if (changed) {
      p.layout.junctions = p.layout.junctions.filter((j) => !drop.has(j.id));
      p.layout.wires = p.layout.wires.filter((w) => !drop.has(w.a) && !drop.has(w.b));
    }
  }
}
export function cut(p, i) {
  const [wire] = p.layout.wires.splice(i, 1);
  if (!wire) return;
  const all = index(p),
    net = all.get(wire.a).net;
  // Preserve the original name and metadata on side A. Explicitly isolate
  // side B unless another path still joins the endpoints.
  const reached = new Set([wire.b]);
  for (const k of reached)
    for (const { a, b } of p.layout.wires) {
      if (k === a) reached.add(b);
      if (k === b) reached.add(a);
    }
  if (reached.has(wire.a)) return prune(p);
  const refresh = onLogicEdit(p.ir);
  const other = [...reached].filter((k) => !all.get(k).junction).length <= 1 ? null : newNet(p);
  const left = [...all.values()].filter((t) => !t.junction && t.net === net && !reached.has(t.key));
  for (const k of reached) {
    const t = all.get(k);
    t.table[t.name] = other;
  }
  if (
    left.length === 1 &&
    /^N\d+$/.test(net) &&
    p.ir.nets[net]?.origin === 'author' &&
    Object.keys(p.ir.nets[net]).length === 1
  ) {
    left[0].table[left[0].name] = null;
    delete p.ir.nets[net];
    for (const j of p.layout.junctions) if (j.net === net) j.net = null;
  }
  prune(p);
  refresh?.();
}
export function remove(p, ids) {
  const incident = new Set(
    p.ir.components.filter((c) => ids.has(c.id)).flatMap((c) => pins(c).map((t) => t.key)),
  );
  let i;
  while ((i = p.layout.wires.findIndex((w) => incident.has(w.a) || incident.has(w.b))) !== -1)
    cut(p, i);
  const refresh = onLogicEdit(p.ir);
  p.ir.components = p.ir.components.filter((c) => !ids.has(c.id));
  p.layout.parts = p.layout.parts.filter((c) => !ids.has(c.id));
  refresh?.();
}
export function rename(p, old, name) {
  if (
    !/^[a-zA-Z_0-9+.-]{1,64}$/.test(name) ||
    ['__proto__', 'constructor', 'prototype'].includes(name) ||
    Object.hasOwn(p.ir.nets, name)
  )
    throw Error('网络名称不合法或已存在');
  const refresh = onLogicEdit(p.ir);
  p.ir.nets[name] = p.ir.nets[old];
  delete p.ir.nets[old];
  for (const t of index(p).values()) if (t.net === old) t.table[t.name] = name;
  refresh?.();
}

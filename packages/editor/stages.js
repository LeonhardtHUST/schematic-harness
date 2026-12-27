import { routeBanks } from './router.js';

const gateSymbol = (c) =>
  c.device_class === 'logic_gate' && /^logic_basic\.(and|or|nand|nor|xor|not)$/.test(c.type);
const gatePackage = (c) =>
  (c.device_kind === 'logic_gate_ic' && /^SN74HC\d\dN$/.test(c.value)) ||
  (c.device_kind === 'flip_flop' && c.value === 'SN74HC74N');

// Stable signal-flow order. Keep independent front ends in the same column.
function levels(devices, links) {
  const remaining = new Set(devices),
    result = [];
  while (remaining.size) {
    const layer = [...remaining].filter(
      (c) => !links.some((l) => l.to === c && remaining.has(l.from)),
    );
    if (!layer.length) layer.push(remaining.values().next().value);
    result.push(layer);
    for (const c of layer) remaining.delete(c);
  }
  return result;
}

function amplifiers(amps, passives) {
  const connections = new Map();
  for (const c of passives) {
    const { 1: a, 2: b } = c.terminals;
    if (!a || !b || a === b) return;
    for (const [start, end] of [
      [a, b],
      [b, a],
    ]) {
      if (!connections.has(start)) connections.set(start, []);
      connections.get(start).push({ c, end });
    }
  }
  const inputs = ['IN_PLUS', 'IN_MINUS'];
  const source = new Map(amps.map((c) => [c.terminals.OUT, c]));
  const rails = new Set(amps.flatMap((c) => Object.values(c.power_terminals ?? {})));
  const inputNets = amps.flatMap((c) => inputs.map((k) => c.terminals[k]));
  for (const n of inputNets)
    if (!source.has(n) && inputNets.filter((v) => v === n).length > 1) rails.add(n);
  const links = [];
  for (const to of amps)
    for (const input of inputs) {
      const net = to.terminals[input];
      if (!net || rails.has(net)) continue;
      const seen = new Set([net, to.terminals.OUT]);
      const queue = [{ net, path: [] }];
      for (const q of queue) {
        const from = source.get(q.net);
        if (from) {
          if (from !== to) links.push({ from, to, input, path: q.path });
          break;
        }
        if (q.path.length >= 3) continue;
        for (const edge of connections.get(q.net) ?? []) {
          if (
            seen.has(edge.end) ||
            rails.has(edge.end) ||
            (inputNets.includes(edge.end) && !source.has(edge.end))
          )
            continue;
          seen.add(edge.end);
          queue.push({ net: edge.end, path: [...q.path, edge] });
        }
      }
    }
  const layers = levels(amps, links);
  const placed = new Map();
  function put(c, x, y, near, vertical = false) {
    if (placed.has(c)) return;
    const reverse = near !== undefined && near === c.terminals[2];
    placed.set(c, { id: c.id, x, y, rotation: (vertical ? 90 : 0) + (reverse ? 180 : 0) });
  }
  for (const [col, layer] of layers.entries()) {
    const rank = (c) => (links.find((l) => l.from === c)?.input === 'IN_PLUS' ? 0 : 1);
    layer.sort((a, b) => rank(a) - rank(b));
    const depth = Math.max(
      1,
      ...links.filter((l) => layer.includes(l.to)).map((l) => l.path.length),
    );
    const previous = layers[col - 1];
    const x = col ? placed.get(previous[0]).x + 324 + depth * 192 : 540;
    for (const [i, c] of layer.entries()) {
      const incoming = links.filter((l) => l.to === c);
      const prior = placed.get(incoming[0]?.from);
      const baseline =
        layer.length === 1 && incoming.length === 1 && prior
          ? prior.y
          : 420 + (i - (layer.length - 1) / 2) * 444;
      put(c, x, baseline);
    }
  }
  // Work backwards from each input. Direct feedback is the inner loop;
  // feedback via an intermediate summing node follows an outer track.
  for (const amp of amps) {
    const { x, y } = placed.get(amp);
    const output = amp.terminals.OUT;
    for (const input of inputs) {
      const start = amp.terminals[input],
        sign = input === 'IN_PLUS' ? -1 : 1;
      if (!start || rails.has(start)) continue;
      const adjacent = connections.get(start) ?? [];
      const direct = adjacent.filter((e) => e.end === output);
      for (const [i, e] of direct.entries()) put(e.c, x, y + sign * (136 + i * 90), start);
      const feed = links.find((l) => l.to === amp && l.input === input);
      const chain = feed?.path ?? [];
      if (!feed) {
        const entry = adjacent.find(
          (e) =>
            e.end !== output && !amps.some((c) => inputs.some((k) => c.terminals[k] === e.end)),
        );
        if (entry) {
          chain.push(entry);
          const next = (connections.get(entry.end) ?? []).find(
            (e) =>
              e.c !== entry.c &&
              e.end !== output &&
              !rails.has(e.end) &&
              !amps.some((c) => inputs.some((k) => c.terminals[k] === e.end)),
          );
          if (next) chain.push(next);
        }
      }
      const paired = links.filter((l) => l.to === amp).length > 1;
      const line = y + sign * (paired ? 86 : 14);

      for (const [i, edge] of chain.entries()) {
        const cx = x - 216 - i * 192;
        put(edge.c, cx, line, edge.end);
        const net = edge.end;
        if (i === chain.length - 1) break;
        for (const other of connections.get(net) ?? []) {
          if (chain.some((e) => e.c === other.c)) continue;
          if (other.end === output)
            put(other.c, x - 104, y + sign * (136 + direct.length * 90), net);
          else put(other.c, cx - 96, line - sign * 124, sign > 0 ? other.end : net, true);
        }
      }
    }
  }
  // Bias legs and gain-setting bridges between parallel input stages.
  for (const c of passives) {
    if (placed.has(c)) continue;
    const ends = Object.values(c.terminals);
    const attached = amps
      .flatMap((a) =>
        inputs
          .filter((k) => ends.includes(a.terminals[k]))
          .map((k) => ({ a, k, ...placed.get(a) })),
      )
      .sort((a, b) => a.y - b.y);
    if (attached.length === 2 && attached[0].x === attached[1].x) {
      const [first, last] = attached;
      put(c, first.x - 112, (first.y + last.y) / 2, first.a.terminals[first.k], true);
    } else if (attached.length) {
      const { a, k, x, y } = attached[0],
        sign = k === 'IN_PLUS' ? -1 : 1;
      put(
        c,
        x - 112,
        y + sign * 206,
        sign > 0 ? a.terminals[k] : ends.find((n) => n !== a.terminals[k]),
        true,
      );
    } else {
      const driver = source.get(ends[0]) ?? source.get(ends[1]);
      if (!driver) return;
      const { x, y } = placed.get(driver);
      put(c, x + 222, y, driver.terminals.OUT);
    }
  }
  return placed;
}

function packageBanks(chips, pins) {
  const outputs = (c) =>
    new Set(
      Object.values(c.package_units ?? {})
        .flatMap((u) => [u?.OUT, u?.Y, u?.Q, u?.QN])
        .filter(Boolean),
    );
  const drivers = new Map();
  for (const c of chips)
    for (const key of outputs(c)) if (c.terminals[key]) drivers.set(c.terminals[key], c);
  const links = [];
  for (const to of chips)
    for (const net of Object.values(to.terminals)) {
      const from = drivers.get(net);
      if (from && from !== to) links.push({ from, to });
    }
  const order = levels(chips, links).flat();
  const placed = new Map();
  const members = order.map((c) => pins(c));
  const peers = new Map();
  for (const [i, list] of members.entries())
    for (const pin of list) {
      if (!pin.net) continue;
      if (!peers.has(pin.net)) peers.set(pin.net, new Set());
      peers.get(pin.net).add(i);
    }
  for (const [i, c] of order.entries()) {
    const groups = new Map(),
      list = members[i],
      rows = Math.ceil(list.length / 2);
    for (const pin of list) {
      const key = pin.net || pin;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(pin);
    }
    // Allocate whole local fan-outs to banks. Penalize inter-chip signals
    // facing away from their peer and prefer inputs on the left.
    const blocks = [...groups.values()]
      // Ground can occupy more than one full bank when both spare and
      // active inputs are tied low. Split only when one side cannot fit it.
      .flatMap((group) =>
        gatePackage(c) && group.length > rows ? [group.slice(0, rows), group.slice(rows)] : [group],
      )
      .map((group) => {
        const net = group[0].net;
        const remote = [...(peers.get(net) ?? [])].filter((j) => j !== i);
        const supply = group.find((p) => p.field !== 'terminals');
        const output = group.some((p) => drivers.get(p.net) === c);
        const dir =
          supply && !i
            ? Number(supply.name) > rows
              ? 1
              : -1
            : remote.length
              ? Math.sign(remote.reduce((s, v) => s + v - i, 0))
              : output
                ? 1
                : -1;
        // Keep the longest through-signals outside the supply bus.
        const rank = supply
          ? Number(supply.name) > rows
            ? -1.5
            : 100
          : remote.length
            ? -Math.max(...remote.map((j) => Math.abs(j - i)))
            : 1;
        return {
          group,
          dir,
          rank,
          weight: supply ? 20 : remote.length ? 50 : group.length > 1 ? 1 : 2,
          net,
        };
      })
      .sort((a, b) => a.rank - b.rank || String(a.net).localeCompare(String(b.net), 'en'));
    let states = new Map([[0, { cost: 0, banks: [[], []] }]]);
    for (const { group, dir, weight } of blocks) {
      const next = new Map();
      for (const [used, { cost, banks }] of states)
        for (const side of [0, 1]) {
          const count = used + (side ? 0 : group.length);
          const score = cost + ((side ? 1 : -1) === dir ? 0 : weight);
          if (count > rows || score >= (next.get(count)?.cost ?? Infinity)) continue;
          const copy = banks.slice();
          copy[side] = banks[side].concat(group);
          next.set(count, { cost: score, banks: copy });
        }
      states = next;
    }
    const best = states.get(rows);
    if (!best) return;
    const pinOrder = best.banks[0].concat(best.banks[1].reverse()).map((p) => p.name);
    placed.set(c, { id: c.id, x: 220 + i * 400, y: 270, pinOrder });
  }
  return placed;
}

export function multiStage(components, pins, numberedPins) {
  const layout = routedStages(components, pins, numberedPins);
  if (layout || components.length > 100 || !components.some((c) => c.device_kind === 'flip_flop'))
    return layout;
  // When a register bank exhausts the search grid, route its feedback and
  // shared controls on separate tracks instead of crossing through packages.
  if (components.every((c) => gateSymbol(c) || gatePackage(c)))
    return registerTracks(components, pins, numberedPins);
}

function routedStages(components, pins, numberedPins) {
  // The general canvas still handles mixed devices and larger documents.
  if (components.length < 2 || components.length > 48) return;
  const sorted = [...components].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const gates = sorted.filter(gateSymbol);
  if (gates.length) {
    const chips = sorted.filter(gatePackage);
    if (gates.length + chips.length !== sorted.length || chips.length > 10) return;
    const placed = packageBanks(chips, pins);
    if (!placed || !placeGates(gates, pins, placed)) return;
    return routed(placed, pins, numberedPins);
  }
  const active = sorted.filter((c) => !c.type.startsWith('passive.'));
  if (active.length < 2 || active.length > 10) return;
  const passives = sorted.filter((c) => !active.includes(c));
  const analog = active.every((c) => c.type === 'analog.opamp');
  let placed;
  if (analog && passives.every((c) => pins(c).length === 2)) placed = amplifiers(active, passives);
  else if (
    !passives.length &&
    active.every(
      (c) =>
        pins(c).length > 2 && pins(c).length <= 32 && pins(c).every((t) => /^\d+$/.test(t.name)),
    )
  )
    placed = packageBanks(active, pins);
  if (!placed || placed.size !== components.length) return;
  const initial = routed(placed, pins, numberedPins);
  if (initial || !components.every(gatePackage)) return initial;
  // When a row of packages saturates the available tracks, stagger the
  // packages and allow extra channels above and below their pin banks.
  let i = 0;
  for (const part of placed.values()) {
    part.x = 220 + i * 510;
    part.y = 350 + (i % 3) * 156;
    i++;
  }
  return routed(placed, pins, numberedPins, true);
}

function registerTracks(components, pins, numberedPins) {
  const parts = [],
    wires = [],
    junctions = [],
    buses = new Map();
  let x = 0;
  const y = 300;
  for (const c of components) {
    const gate = gateSymbol(c);
    const width = gate ? 176 : 350;
    x += width;
    parts.push({ id: c.id, x, y });
    const pads = gate
      ? pins(c).map((p) => ({
          ...p,
          side: p.name === 'Y' ? 1 : -1,
          y: p.name === 'Y' || c.type === 'logic_basic.not' ? 0 : p.name === 'A' ? -14 : 14,
        }))
      : numberedPins(c);
    if (!gate && (pads.length !== 14 || !pads.every((p) => /^\d+$/.test(p.name)))) return;
    for (const side of [-1, 1]) {
      const bank = pads.filter((p) => p.side === side && p.net);
      for (const [i, p] of bank.entries()) {
        const column = x + side * ((gate ? 96 : 182) + i * 22);
        if (!buses.has(p.net)) buses.set(p.net, []);
        buses.get(p.net).push({ x: column, key: p.key, offset: p.y });
      }
    }
    x += width;
  }
  // Each pin has its own vertical escape. Reuse a horizontal track only
  // beyond the last pin of the previous bus. Only interior taps need dots.
  const top = [],
    bottom = [];
  for (const [net, taps] of buses) {
    if (taps.length < 2) continue;
    taps.sort((a, b) => a.x - b.x);
    const side = taps.reduce((sum, p) => sum + p.offset, 0) < 0 ? -1 : 1;
    const tracks = side === -1 ? top : bottom;
    let lane = 0;
    while (tracks[lane] >= taps[0].x - 20) lane++;
    tracks[lane] = taps.at(-1).x;
    const row = y + side * (166 + lane * 26);
    const point = (p) => ({ x: p.x, y: row });
    const [first, last] = [taps[0], taps.at(-1)];
    let a = first.key,
      bends = [point(first)];
    for (const tap of taps.slice(1, -1)) {
      const id = 'j' + (junctions.length + 1);
      junctions.push({ id, ...point(tap), net });
      wires.push({ a, b: id, bends }, { a: tap.key, b: id, bends: [point(tap)] });
      a = id;
      bends = [];
    }
    wires.push({
      a,
      b: last.key,
      bends: [...bends, point(last), { x: last.x, y: y + last.offset }],
    });
  }
  if (wires.length <= 2048) return { parts, wires, junctions };
}

function routed(placed, pins, numberedPins, dense = false) {
  const pads = [],
    obstacles = [];
  for (const [c, part] of placed) {
    const { x, y, rotation } = part;
    if (part.pinOrder) {
      obstacles.push({ x, y, w: 110, h: Math.ceil(part.pinOrder.length / 2) * 13 + 48 });
      for (const p of numberedPins(c, part.pinOrder))
        pads.push({ ...p, x: x + p.x, y: y + p.y, dx: p.side, dy: 0 });
    } else if (gateSymbol(c)) {
      obstacles.push({ x, y, w: 60, h: 46 });
      for (const pin of pins(c)) {
        const dx = pin.name === 'Y' ? 1 : -1;
        const offset = dx === 1 || c.type === 'logic_basic.not' ? 0 : pin.name === 'A' ? -14 : 14;
        pads.push({ ...pin, x: x + dx * 60, y: y + offset, dx, dy: 0 });
      }
    } else if (c.type === 'analog.opamp') {
      obstacles.push({ x, y, w: 60, h: 60 });
      for (const pin of pins(c)) {
        const [dx, dy, offset] =
          {
            OUT: [1, 0, 0],
            IN_PLUS: [-1, 0, -14],
            IN_MINUS: [-1, 0, 14],
            V_PLUS: [0, -1, 0],
            V_MINUS: [0, 1, 0],
          }[pin.name] ?? [];
        if (!dx && !dy) return;
        pads.push({ ...pin, x: x + dx * 60, y: y + dy * 60 + offset, dx, dy });
      }
    } else {
      const vertical = rotation % 180 !== 0;
      obstacles.push({ x, y, w: vertical ? 32 : 60, h: vertical ? 60 : 32 });
      for (const pin of pins(c)) {
        const sign = (pin.name === '1' ? -1 : 1) * (rotation >= 180 ? -1 : 1);
        const dx = vertical ? 0 : sign,
          dy = vertical ? sign : 0;
        pads.push({ ...pin, x: x + dx * 60, y: y + dy * 60, dx, dy });
      }
    }
  }
  for (const [i, a] of obstacles.entries()) {
    if (
      obstacles
        .slice(i + 1)
        .some((b) => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h)
    )
      return;
  }
  return routeBanks([...placed.values()], pads, obstacles, dense);
}

// Place conceptual gates by dependency depth. Named A/B/Y terminals must
// escape the same points the editor uses for both distinctive and IEC shapes.
function placeGates(components, pins, placed) {
  const sorted = [...components].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const drivers = new Map(sorted.map((chip) => [chip.terminals.Y, chip]));
  const incoming = new Map();
  const links = [];
  for (const to of sorted) {
    const names = to.type === 'logic_basic.not' ? ['A', 'Y'] : ['A', 'B', 'Y'];
    if (pins(to).length !== names.length || !names.every((name) => to.terminals[name])) return;
    const sources = [to.terminals.A, to.terminals.B]
      .filter(Boolean)
      .map((net) => drivers.get(net))
      .filter(Boolean);
    incoming.set(to, sources);
    for (const from of sources) links.push({ from, to });
  }
  const layers = levels(sorted, links);
  const mid = 120 + (Math.max(...layers.map((l) => l.length)) - 1) * 90;
  const startX = 220 + placed.size * 400;
  for (const [i, layer] of layers.entries()) {
    const rank = (c) => {
      const parents = incoming.get(c);
      return parents.length
        ? parents.reduce((sum, p) => sum + (placed.get(p)?.y ?? mid), 0) / parents.length
        : mid;
    };
    layer.sort((a, b) => rank(a) - rank(b));
    for (const [j, chip] of layer.entries()) {
      const x = startX + i * 340,
        y = mid + (2 * j - layer.length + 1) * 90;
      placed.set(chip, { id: chip.id, x, y });
    }
  }
  return true;
}

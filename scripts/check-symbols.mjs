import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LOGIC_STYLES } from '../packages/core/logic-styles.js';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { devices, pins, prepare } from '../packages/editor/model.js';
import { importVerilog } from '../packages/hdl/import.js';
import { renderSchematic } from '../packages/render/index.js';
import { scene } from '../packages/editor/draw.js';
import { embedFonts } from '../packages/editor/fonts/index.js';

export function mixedGates() {
  const source = readFileSync(
    new URL('../docs/evidence/hdl/examples/mixed.v', import.meta.url),
    'utf8',
  );
  const { ir, contract } = importVerilog(source, 'gates');
  const { ieee, iec, gbt } = LOGIC_STYLES;
  const parts = [
    [0, 0],
    [0, 180],
    [280, 90],
    [280, 320],
    [560, 260],
    [560, 0],
  ].map(([x, y], i) => ({ id: 'G' + (i + 1), x, y, rotation: 0 }));
  const options = {
    preset: 'custom',
    layout: { parts },
    symbol_instance_overrides: { G1: ieee, G2: gbt, G3: iec, G4: ieee, G5: gbt, G6: ieee },
  };
  return { ir, contract, options };
}

export function fanoutGates() {
  const source = readFileSync(
    new URL('../docs/evidence/hdl/examples/fanout.v', import.meta.url),
    'utf8',
  );
  const { ir, contract } = importVerilog(source, 'gates');
  const parts = [
    [0, 0],
    [360, -210],
    [360, -70],
    [360, 70],
    [360, 210],
  ].map(([x, y], i) => ({ id: 'G' + (i + 1), x, y, rotation: 0 }));
  const layout = prepare({ ir, layout: { parts } }).layout;
  // Route A and B across the four-way fan-out without joining it.
  for (const w of layout.wires) {
    const pin = JSON.parse(w.a)[2];
    if (pin !== 'Y') w.bends = [{ x: -120, y: pin === 'A' ? -56 : 84 }];
  }
  const { ieee, iec, gbt } = LOGIC_STYLES;
  const options = {
    preset: 'custom',
    layout,
    symbol_instance_overrides: { G1: ieee, G2: iec, G3: ieee, G4: gbt, G5: iec },
  };
  return { ir, contract, options };
}

const fixture = (name) =>
  JSON.parse(readFileSync(new URL('../tests/fixtures/' + name + '.ir.json', import.meta.url)));

// Both resistor leads meet package pins. The top rail must survive
// hiding the third pin while its branch dot disappears.
function sharedSupply() {
  const ir = fixture('lm393p-pullups');
  for (const r of ir.components.slice(1)) r.terminals[1] = 'VCC_IC';
  delete ir.nets.V_PULLUP;
  const wires = ir.observations.wires;
  const pullups = wires.pop();
  wires.find((w) => w.id === 'w_vcc_ic').pins.push(...pullups.pins);
  return ir;
}

function sharedReference() {
  const ir = fixture('ads8681w-domains');
  for (const [id, input] of [
    ['R1', 'AIN_P'],
    ['R2', 'AIN_M'],
  ]) {
    const terminals = { 1: 'VREF', 2: input };
    ir.components.push({
      id,
      type: 'passive.resistor',
      device_class: 'passive',
      value: '1 kΩ',
      terminals,
    });
    for (const [pin, net] of Object.entries(terminals))
      ir.observations.wires.find((w) => w.net_labels.includes(net)).pins.push(id + '.' + pin);
  }
  return ir;
}

export function railCases() {
  return [
    {
      ir: sharedSupply(),
      net: 'VCC_IC',
      setting: 'supply_pins',
      label: 'Supply pins 4 and 8',
      angle: 0,
    },
    {
      ir: sharedReference(),
      net: 'VREF',
      setting: 'reference_voltage_pins',
      label: 'VREF pin 2',
      angle: 90,
    },
  ];
}

export function symbolCases() {
  const cases = [];
  const classic = [];
  for (const [prefix, title, template] of devices) {
    const add = (variant = '', style = {}, overrides = {}, list = cases) => {
      const id = prefix + '1';
      const c = { id, ...structuredClone(template), ...overrides };
      const nets = {};
      for (const [i, pin] of pins(c).entries()) {
        pin.table[pin.name] = 'N' + i;
        nets['N' + i] = { origin: 'author' };
      }
      const p = prepare({ ir: { components: [c], nets }, layout: { parts: [{ id, x: 0, y: 0 }] } });
      list.push({ name: title + variant, p, styles: new Map([[id, { origin: {}, ...style }]]) });
    };
    add();
    if (template.type === 'switch_control.spst') add(' · closed', {}, { state: 'closed' });
    if (template.type === 'passive.resistor') add(' · zigzag', { origin: { system: 'IEEE' } });
    if (template.device_class === 'logic_gate') {
      add(' · rectangular', { logic_shape: 'rectangular' });
      add(' · alias', {}, { type: template.type.replace('logic_basic.', 'logic.') });
    }
    if (template.power_terminals || template.power_unit_connections)
      add(' · signals', { supply_pins_rendered: false });
    if (template.type === 'mixed_signal.adc') {
      add(' · no VREF', { reference_voltage_pins_rendered: false });
      add(' · signals only', {
        reference_voltage_pins_rendered: false,
        supply_pins_rendered: false,
      });
    }
    if (template.type === 'energy.dc_voltage_source')
      add(' · classic', { origin: { system: 'IEEE' } }, {}, classic);
    if (template.type === 'energy.dc_current_source' || template.type === 'analog.opamp') {
      const origin = { system: null, compliance: 'legacy-ieee' };
      add(' · classic', { origin }, {}, classic);
      if (template.type === 'analog.opamp')
        add(' · classic signals', { origin, supply_pins_rendered: false }, {}, classic);
    }
  }
  return [...cases, ...classic];
}

const rotations = [0, 90, 180, 270];
function component({ p, styles }) {
  return scene(p, undefined, styles).html.match(/<g data-component="[^"]+"[^>]*>.*?<\/g>/)[0];
}

function touches([x, y], item) {
  if (item.kind === 'circle') return Math.abs(Math.hypot(item.x - x, item.y - y) - item.r) < 0.001;
  if (item.kind !== 'path') return false;
  return item.points.slice(1).some(([u, v], i) => {
    const [a, b] = item.points[i];
    const dx = u - a,
      dy = v - b;
    const t = Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(a + t * dx - x, b + t * dy - y) < 0.001;
  });
}

export function inspectSymbol({ p, styles, name }, view, interactive) {
  const [c] = p.ir.components;
  const style = styles.get(c.id);
  const visible = pins(c).filter(
    (pin) =>
      !(style.supply_pins_rendered === false && pin.field !== 'terminals') &&
      !(style.reference_voltage_pins_rendered === false && pin.name === '2'),
  );
  if (visible.every((pin) => /^\d+$/.test(pin.name)))
    visible.sort((a, b) => Number(a.name) - Number(b.name));
  const { items, html } = view;
  const pads = items.filter((item) => item.pin);
  const start = items.indexOf(pads[0]) - 1;
  const body = items.slice(0, start);
  if (style.logic_shape === 'rectangular') {
    const [mark] = body.filter((item) => item.kind === 'text');
    const { x, y, rotation } = p.layout.parts[0];
    assert.deepEqual([mark.x, mark.y, mark.angle], [x, y - (rotation % 180 ? 19 : 14), 0], name);
  }
  const paths = items.filter((item) => item.kind === 'path');
  let expected =
    c.type === 'mixed_signal.adc' ||
    c.package_units ||
    c.type.startsWith('logic') ||
    c.type === 'analog.opamp' ||
    (c.type === 'passive.resistor' && style.origin.system !== 'IEEE')
      ? 1
      : 0;
  if (c.type === 'analog.opamp' && style.origin.compliance !== 'legacy-ieee') expected++;
  assert.equal(paths.filter((path) => path.closed).length, expected, name);
  for (const source of [html, interactive.html]) {
    assert.doesNotMatch(source, /NaN|Infinity|undefined/);
    const ds = [...source.matchAll(/<path d="M([^"]+)"/g)].map((m) => m[1]);
    assert.equal(ds.length, paths.length, name);
    paths.forEach(({ closed, points }, i) => {
      assert.equal(ds[i].endsWith('Z'), !!closed, name + ' closure');
      assert.equal(ds[i].split('L').length, points.length - Number(!!closed), name);
      if (closed) assert.deepEqual(points[0], points.at(-1), name);
      for (let j = 1; j < points.length; j++)
        assert.notDeepEqual(points[j], points[j - 1], name + ' empty segment');
    });
  }
  assert.deepEqual(
    [...interactive.html.matchAll(/data-pin="(\d+)"/g)].map((m) => interactive.coords[m[1]]),
    visible.map((v) => v.key),
    name,
  );
  assert.deepEqual(
    pads.map((v) => [v.pin, v.net]),
    visible.map((v) => [v.name, v.net]),
    name,
  );
  assert.equal(new Set(pads.map((v) => [v.x, v.y].join())).size, visible.length, name);
  for (const pad of pads) {
    const lead = items[items.indexOf(pad) - 1];
    assert.deepEqual(lead.points[1], [pad.x, pad.y], name);
    assert.ok(
      body.some(
        (shape) =>
          touches(lead.points[0], shape) &&
          (!/^logic(?:_basic)?\.xor$/.test(c.type) || !!shape.closed),
      ),
      name + ' detached pin ' + pad.pin,
    );
  }
  return { name, type: c.type, pins: pads.length, closedPaths: expected };
}

// Compare the visible component body, pin labels, leads and pads with the
// reviewed 0° drawing. Free captions outside the component are laid out anew.
export function inspectPose({ p, styles, name }, reference, items, angle) {
  const [chip] = p.ir.components;
  const style = styles.get(chip.id);
  const [part] = p.layout.parts;
  const shape = (xs) => xs.slice(0, xs.findLastIndex((i) => i.pin) + 1);
  const base = shape(reference);
  const rotated = shape(items);
  const message = name + ' ' + angle + '°';
  assert.equal(rotated.length, base.length, message);
  function rotate([a, b]) {
    const x = a - part.x,
      y = b - part.y;
    const [u, v] = [
      [x, y],
      [-y, x],
      [-x, -y],
      [y, -x],
    ][angle / 90];
    return [part.x + u, part.y + v];
  }
  const lastBody = base.findIndex((i) => i.pin) - 2;
  for (const [i, original] of base.entries()) {
    const expected = { ...original };
    if (original.points) {
      let pts = original.points;
      // The minus stays horizontal when the voltage source turns vertical.
      if (i === lastBody && chip.type === 'energy.dc_voltage_source' && angle % 180) {
        const [[a, y], [b]] = pts;
        const x = (a + b) / 2;
        pts = [
          [x, y - 5],
          [x, y + 5],
        ];
      }
      expected.points = pts.map(rotate);
    } else {
      [expected.x, expected.y] = rotate([original.x, original.y]);
      expected.angle += angle;
      if (original.kind === 'text' && chip.type === 'analog.opamp') expected.angle = 0;
      if (original.kind === 'text' && style.logic_shape === 'rectangular') {
        Object.assign(expected, { x: part.x, y: part.y - (angle % 180 ? 19 : 14), angle: 0 });
      }
    }
    // SVG and both mechanical backends serialize negative zero as zero.
    assert.equal(JSON.stringify(rotated[i]), JSON.stringify(expected), message + ' item ' + i);
  }
}

export function inspectLibrary(cases = symbolCases()) {
  const variants = cases.map((entry) => {
    const { p, styles } = entry;
    let result;
    p.layout.parts[0].rotation = 0;
    const reference = scene(p, undefined, styles);
    for (const angle of rotations) {
      p.layout.parts[0].rotation = angle;
      const view = angle ? scene(p, undefined, styles) : reference;
      inspectPose(entry, reference.items, view.items, angle);
      result = inspectSymbol(
        entry,
        view,
        scene(p, { selected: new Set([p.ir.components[0].id]) }, styles),
      );
    }
    p.layout.parts[0].rotation = 0;
    return result;
  });
  return {
    devices: devices.length,
    rotations,
    poses: variants.length * rotations.length,
    pins: variants.reduce((n, v) => n + v.pins, 0) * rotations.length,
    variants,
  };
}

function railPanels() {
  return railCases().flatMap(({ ir, setting, label, angle }) => {
    const layout = prepare({ ir }).layout;
    layout.parts[0].rotation = angle;
    return ['show', 'hide'].map((visibility) => {
      const user_settings = {
        supply_pins: 'show',
        external_pullups: 'show',
        [setting]: visibility,
      };
      const { svg } = renderSchematic(ir, {
        backend: 'svg',
        layout,
        powerPresentation: { user_settings },
      });
      const title = ir.components[0].value + ' · U1 at ' + angle + '°';
      return `<section><header><b>${title}</b>${label} ${visibility === 'show' ? 'shown' : 'hidden'}</header>${svg}</section>`;
    });
  });
}

async function atlas(cases, target) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: process.env.SCHEMATIC_EDITOR_BROWSER });
  try {
    const page = await browser.newPage({
      viewport: { width: 1820, height: Math.ceil(cases.length / 7) * 290 },
    });
    const tiles = cases.map((entry, i) => {
      return (
        '<g transform="translate(' +
        (130 + 260 * (i % 7)) +
        ' ' +
        (160 + 290 * Math.floor(i / 7)) +
        ')">' +
        '<rect x="-126" y="-156" width="252" height="282" fill="white"/>' +
        '<text x="0" y="-130" fill="#08796b" font-size="14" text-anchor="middle">' +
        entry.name +
        '</text>' +
        component(entry) +
        '</g>'
      );
    });
    await page.setContent(
      '<body style="margin:0;background:#e7eef2">' +
        embedFonts(
          '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" font-family="JetBrains Maple Mono, monospace" stroke-width="2">' +
            tiles.join('') +
            '</svg>',
        ) +
        '</body>',
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(target, 'atlas.png') });
    // Compare the actual rotated components rather than rotating a screenshot.
    const revised = [
      '电感',
      '直流电压源',
      '直流电流源',
      '运放',
      '运放 · signals',
      '运放 · classic',
      '运放 · classic signals',
    ];
    const columns = revised.map((name, x) => {
      const entry = cases.find((c) => c.name === name);
      const rows = rotations.map((angle, y) => {
        entry.p.layout.parts[0].rotation = angle;
        return `<g transform="translate(0 ${115 + 150 * y})">${component(entry)}</g>`;
      });
      entry.p.layout.parts[0].rotation = 0;
      const title = name
        .replace(' · classic', ' · 三角形')
        .replace(/(?: ·)? signals$/, ' · 隐藏电源');
      return `<g transform="translate(${168 + 188 * x} 0)"><text y="24" font-size="14" fill="#08796b">${title}</text>${rows.join('')}</g>`;
    });
    const headings = rotations.map((a, i) => `<text x="38" y="${120 + 150 * i}">${a}°</text>`);
    await page.setViewportSize({ width: 94 + 188 * revised.length, height: 640 });
    await page.setContent(
      '<body style="margin:0">' +
        embedFonts(
          `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" text-anchor="middle" font-family="JetBrains Maple Mono,monospace" fill="#24455a" stroke-width="2">${headings.join('')}${columns.join('')}</svg>`,
        ),
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(target, 'revised.png') });
    // Repeat the exact fault injected by the regression test, keeping zoom,
    // clipping and stroke width identical for both halves of the comparison.
    const panels = ['XOR', 'AND'].flatMap((name, i) => {
      const { p, styles } = cases.find((row) => row.name === name);
      const current = scene(p, undefined, styles).html;
      assert.match(current, /d="M-38 -28[^"]+Z"/);
      return [current.replace('Z"', 'L-38 -28"'), current].map(
        (body, j) =>
          '<section><b>G' +
          (i + 1) +
          ' ' +
          name +
          ' / ' +
          (j ? 'Z' : 'L') +
          '</b>' +
          '<svg width="288" height="144" viewBox="-50 -32 24 12" stroke-width="2">' +
          body +
          '</svg></section>',
      );
    });
    await page.setViewportSize({ width: 600, height: 392 });
    await page.setContent(
      '<style>body{display:grid;grid-template-columns:1fr 1fr;gap:8px;background:#e7eef2;color:#08796b;font:16px monospace}section{background:white}b{display:block;padding:10px 16px}svg{display:block}</style>' +
        panels.join(''),
    );
    await page.screenshot({ path: join(target, 'seams.png') });
    const source = await readFile(
      new URL('../docs/evidence/hdl/examples/half.v', import.meta.url),
      'utf8',
    );
    const { ir } = importVerilog(source, 'gates');
    const { svg } = renderSchematic(ir, { backend: 'svg' });
    await page.setViewportSize({ width: 1100, height: 1070 });
    await page.setContent('<body style="margin:0">' + svg + '</body>');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(target, 'half-adder.png') });
    const mixed = mixedGates();
    const diagram = renderSchematic(mixed.ir, mixed.options);
    await page.setViewportSize({ width: 1656, height: 1142 });
    await page.setContent('<body style="margin:0">' + diagram.svg + '</body>');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(target, 'mixed.png') });
    const fanout = fanoutGates();
    const view = renderSchematic(fanout.ir, fanout.options);
    await page.setViewportSize({ width: 720, height: 640 });
    await page.setContent('<body style="margin:0">' + view.svg + '</body>');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(target, 'fanout.png'), fullPage: true });
    await page.setViewportSize({ width: 1660, height: 900 });
    await page.setContent(
      `<style>
         body { display:grid; grid-template-columns:1fr 1fr; margin:10px; gap:10px;
                background:#e7eef2; font:17px "JetBrains Maple Mono", monospace }
         section { background:white }
         header { display:flex; justify-content:space-between; color:#08796b;
                  padding:14px 24px; border-bottom:1px solid #e7eef2 }
         b { color:#16384b }
         svg { display:block; width:100%; height:auto }
       </style>` + railPanels().join(''),
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(target, 'rails.png'), fullPage: true });
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const target = process.argv[2] ?? 'docs/evidence/symbols';
  const cases = symbolCases();
  const report = inspectLibrary(cases);
  await mkdir(target, { recursive: true });
  await atlas(cases, target);
  await writeFile(join(target, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(report.devices, 'devices,', report.poses, 'poses,', report.pins, 'pins');
}

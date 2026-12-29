import {
  LOGIC_STYLES,
  GATE_REFERENCES,
  canReviewAsGate,
  familyGroups,
  needsGateReview,
  observedSymbol,
  canonicalLogicType,
  standaloneGate,
} from '../core/logic-styles.js';

const name = (chip) => chip.id + ' ' + canonicalLogicType(chip.type).split('.')[1].toUpperCase();

function details(title, ...lines) {
  const box = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = title;
  box.append(summary);
  for (const text of lines) {
    if (typeof text !== 'string' || !text) continue;
    const line = document.createElement('p');
    line.textContent = text;
    box.append(line);
  }
  return box;
}

function position(values, length) {
  return Array.isArray(values) && values.length === length && values.every(Number.isFinite)
    ? ' (' + values.join(', ') + ')'
    : '';
}

export function crossingDetails(c) {
  const mark = (v) => (v === 'present' ? '有' : v === 'absent' ? '无' : '不明');
  const point = ['T', 'X'].includes(c.geometry) ? c.geometry + ' 形' : '交点';
  const touch = c.endpoint_touches_other_wire;
  return details(
    point + position(c.xy, 2) + ' · 圆点' + mark(c.dot) + ' · 跨线桥' + mark(c.bridge),
    c.wire_a +
      ' / ' +
      c.wire_b +
      (typeof touch === 'boolean' ? (touch ? '，端点相接' : '，未见端点相接') : ''),
    c.reason,
  );
}

function gateDetails(ir, chip) {
  const seen = observedSymbol(ir, chip);
  const ref = GATE_REFERENCES[canonicalLogicType(chip.type)];
  const families = chip.symbol_origin?.candidate_families;
  const candidates =
    Array.isArray(families) && families.length && families.every((x) => typeof x === 'string')
      ? '候选体系为 ' + families.join(' / ') + '。'
      : '';
  return details(
    seen ? '读图记录 ' + seen.id + position(seen.bbox, 4) : '缺少可唯一对应的图元记录',
    seen?.glyph,
    candidates,
    '核对 ' +
      name(chip) +
      ' 时，矩形门应标 “' +
      ref.mark +
      '”，输出端' +
      (ref.bubble ? '有' : '无') +
      '反相圆圈。可参照 IEC ' +
      ref.id +
      ' 或 IEEE 91 ' +
      ref.outline +
      ' 的轮廓。',
  );
}

export function reviewGates(panel, ir) {
  const questions = new Map();
  for (const [question, chips] of familyGroups(ir))
    for (const chip of chips) questions.set(chip, question);
  for (const chip of ir.components.filter(canReviewAsGate)) {
    const question = questions.get(chip);
    if (!question && !needsGateReview(chip)) continue;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.gate = chip.id;
    const label = document.createElement('label');
    const missing = chip.pins_unobserved?.join('、');
    const nets = Object.entries(chip.terminals)
      .map(([pin, net]) => pin + '=' + net)
      .join('，');
    label.append(
      box,
      ' 确认 ' +
        name(chip) +
        ' 为抽象逻辑门（' +
        nets +
        '）' +
        (missing ? '。图中未见 ' + missing + '，仅保留在复核记录中。' : '。'),
    );
    panel.append(label, gateDetails(ir, chip));
    if (question) {
      const row = document.createElement('label');
      const keep = document.createElement('input');
      keep.type = 'checkbox';
      keep.dataset.family = chip.symbol_observation;
      row.append(
        keep,
        ' ' + chip.id + ' 功能已核实，IEC 与 GB/T 均保留为候选。读图疑问为 ' + question.question,
      );
      panel.append(row);
    }
  }
}

export function gateStyles(panel, preset, redraw) {
  let components = [];
  function options() {
    if (preset.value !== 'custom') return { preset: preset.value };
    const entries = [...panel.querySelectorAll('select[data-gate]')].map((select) => [
      select.dataset.gate,
      LOGIC_STYLES[select.value],
    ]);
    return { preset: 'custom', symbol_instance_overrides: Object.fromEntries(entries) };
  }
  function refresh(ir, retain = true) {
    components = ir.components;
    panel.hidden = preset.value !== 'custom';
    const previous = retain ? options().symbol_instance_overrides : undefined;
    panel.replaceChildren();
    if (!panel.hidden) {
      for (const chip of ir.components.filter(standaloneGate)) {
        const label = document.createElement('label');
        const select = document.createElement('select');
        select.dataset.gate = chip.id;
        const ref = GATE_REFERENCES[canonicalLogicType(chip.type)];
        select.add(new Option('IEEE ' + ref.outline, 'ieee'));
        select.add(new Option('GB/T ' + ref.mark, 'gbt'));
        select.add(new Option('IEC ' + ref.id, 'iec'));
        select.value =
          Object.keys(LOGIC_STYLES).find((k) => LOGIC_STYLES[k] === previous?.[chip.id]) ?? 'ieee';
        label.append(name(chip), select);
        panel.append(label);
      }
      const tip = document.createElement('p');
      tip.textContent = panel.childElementCount
        ? '仅影响本次预览和输出，不写入工程。IEC 参照 2025 快照，尚未核对 2026 版。'
        : '图中没有可单独选形的基础逻辑门。';
      panel.append(tip);
    }
    apply();
  }
  function apply() {
    if (preset.value === 'ieee-classic') {
      // Preview the same family as the export without adding overrides to the IR.
      const style = { origin: { system: 'IEEE' } };
      redraw(new Map(components.map(({ id }) => [id, style])));
      return;
    }
    const { symbol_instance_overrides: choices } = options();
    redraw(
      choices &&
        new Map(
          Object.entries(choices).map(([id, origin]) => [
            id,
            { origin, logic_shape: origin.style },
          ]),
        ),
    );
  }
  return { options, refresh, apply };
}

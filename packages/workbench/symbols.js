import {
  LOGIC_STYLES,
  GATE_REFERENCES,
  canReviewAsGate,
  familyQuestion,
  needsGateReview,
  canonicalLogicType,
  standaloneGate,
} from '../core/logic-styles.js';

const name = (chip) => chip.id + ' ' + canonicalLogicType(chip.type).split('.')[1].toUpperCase();

export function reviewGates(panel, ir) {
  for (const chip of ir.components.filter(canReviewAsGate)) {
    const question = familyQuestion(ir, chip);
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
    panel.append(label);
    if (question) {
      const row = document.createElement('label');
      const keep = document.createElement('input');
      keep.type = 'checkbox';
      keep.dataset.family = question.target;
      row.append(
        keep,
        ' ' + chip.id + ' 功能已核实，IEC 与 GB/T 均保留为候选。读图疑问为 ' + question.question,
      );
      panel.append(row);
    }
  }
}

export function gateStyles(panel, preset, redraw) {
  function options() {
    if (preset.value !== 'custom') return { preset: preset.value };
    const entries = [...panel.querySelectorAll('select[data-gate]')].map((select) => [
      select.dataset.gate,
      LOGIC_STYLES[select.value],
    ]);
    return { preset: 'custom', symbol_instance_overrides: Object.fromEntries(entries) };
  }
  function refresh(ir, retain = true) {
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

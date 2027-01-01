import { validConeAudit } from '../hdl/cone-binding.js';
import { hex } from '../hdl/design-binding.js';
import { atInterface } from '../hdl/interface.js';
import { pinTable } from '../hdl/pin-table.js';

export { hex };

const $ = (id) => document.getElementById('hdl' + id);

// The row is a diagnostic outside the Lean certificate. Replay it on the
// bound sources, even if no output received a certificate.
async function checkCounterexample(data, reference) {
  const { generated, comparison } = data.verification;
  const { output, inputs, actual, reference: expected } = generated.counterexample;
  const results =
    generated.status === 'PARTIAL' ? generated.certificate?.outputs : generated.outputs;
  const { readVerilog } = await import('../hdl/read-verilog.js');
  const { evaluateLogic } = await import('../logic/index.js');
  if (
    generated.scope !== 'diagram-export-reference' ||
    !['PARTIAL', 'UNKNOWN'].includes(generated.status) ||
    comparison?.status !== 'UNKNOWN' ||
    reference === undefined ||
    !results?.some((item) => item.name === output && item.status === 'UNKNOWN') ||
    ![0, 1].includes(actual) ||
    expected !== 1 - actual ||
    evaluateLogic(readVerilog(data.source).logic, inputs)[output] !== actual ||
    evaluateLogic(readVerilog(reference.replace(/^\uFEFF/, '')).logic, inputs)[output] !==
      expected ||
    evaluateLogic(atInterface(data), inputs)[output] !== actual
  )
    throw Error('回读反例与图稿、导出或参考不匹配');
}

// Verify the bytes going into the download, not the title or file name. The
// document endpoint supplies its own revision. Draft and note views are local.
export async function checkBinding(data, ir, { contract, style, reference }, document) {
  const report = data.verification;
  const binding = report?.binding;
  if (
    report?.format !== 'hdl-verification/1' ||
    binding?.style !== style ||
    binding.document?.id !== document?.id ||
    binding.document?.revision !== document?.revision ||
    binding.irSha256 !== (await hex(JSON.stringify(ir))) ||
    binding.contractSha256 !== (await hex(JSON.stringify(contract))) ||
    binding.sourceSha256 !== (await hex(data.source)) ||
    binding.referenceSha256 !== (reference === undefined ? undefined : await hex(reference))
  )
    throw Error('核验记录与图稿或导出不匹配，请重新生成');
  // Rebuild both previews locally. Line numbers and pin labels supplied with
  // a receipt are outside its hashes and must never steer a jump.
  const { projectLogic } = await import('../logic-devices/gates.js');
  const { emitVerilog } = await import('../hdl/index.js');
  const { logic, origins } = projectLogic(ir, contract);
  const preview = emitVerilog(logic, { style });
  if (preview.source !== data.source || JSON.stringify(logic) !== JSON.stringify(data.logic))
    throw Error('当前端子接线与导出或证书中的逻辑图不匹配，请重新生成');
  data = { ...data, ...preview, logic, origins };
  if (report.comparison?.status === 'FAIL') {
    const { readVerilog } = await import('../hdl/read-verilog.js');
    const { reproduces, traceDifference } = await import('../hdl/differences.js');
    const parsed = readVerilog(reference.replace(/^\uFEFF/, ''));
    const actual = readVerilog(data.source).logic;
    const row = report.comparison.counterexample;
    if (!reproduces(parsed.logic, actual, row)) throw Error('参考反例与导出不匹配');
    const checked = traceDifference(data, parsed, actual, row);
    data.verification = { ...report, ...checked };
    if (!checked.changedInput) delete data.verification.changedInput;
  }
  const generated = report.generated;
  if (generated?.counterexample) await checkCounterexample(data, reference);
  if (!['PROVED', 'PARTIAL'].includes(generated?.status)) return data;
  const { candidate, usesCones, validScalarAudit } = await import('../hdl/proof-binding.js');
  const cert = generated.certificate;
  const cones = cert?.format === 'hdl-cones/1';
  const complete = generated.status === 'PROVED';
  const pins = JSON.stringify(pinTable(ir, contract, data.ports));
  const include = generated.scope === 'diagram-export-reference';
  const skipped =
    cones && Array.isArray(cert.outputs)
      ? cert.outputs
          .filter((p) => ['LIMIT', 'CHECK_FAILED', 'RETRY_LIMIT'].includes(p.reason))
          .map(({ name, support, reason }) => ({ name, support, reason }))
      : [];
  if (
    (!include && generated.scope !== 'diagram-export') ||
    (include &&
      (reference === undefined ||
        !report.comparison ||
        ['FAIL', 'UNSUPPORTED'].includes(report.comparison.status))) ||
    !report.readback ||
    ['FAIL', 'UNSUPPORTED'].includes(report.readback.status) ||
    cones !== usesCones(contract, logic) ||
    (!cones &&
      (cert?.format !== 'hdl-proof/1' ||
        !complete ||
        cert.outputs !== undefined ||
        cert.complete !== undefined)) ||
    cert.lean !== '4.8.0' ||
    !Array.isArray(cert.axioms) ||
    cert.axioms.length !== 0 ||
    !Array.isArray(cert.goals) ||
    (!cones && !validScalarAudit(cert)) ||
    (cones &&
      (cert.complete !== complete ||
        !validConeAudit(cert) ||
        !Array.isArray(cert.outputs) ||
        cert.hashes?.['skipped.json'] !==
          (skipped.length ? await hex(JSON.stringify(skipped)) : undefined) ||
        cert.hashes?.['cones.json'] !==
          (await hex(
            JSON.stringify(
              cert.outputs
                .filter((p) => p.status === 'PROVED')
                .map(({ name, support }) => ({ name, support })),
            ),
          )) ||
        cert.outputs.length !== contract.outputs.length ||
        new Set(cert.outputs.map((p) => p.name)).size !== contract.outputs.length ||
        cert.outputs.some(
          (p) =>
            !contract.outputs.some((id) => data.ports[id].name === p.name) ||
            (p.status === 'PROVED' && p.reason !== undefined) ||
            !['PROVED', 'UNKNOWN'].includes(p.status),
        ) ||
        !cert.outputs.some((p) => p.status === 'PROVED') ||
        complete !== cert.outputs.every((p) => p.status === 'PROVED'))) ||
    ((cert.physical !== undefined ||
      cert.goals.includes('Pins.bound') ||
      cert.goals.includes('ConePins.correct') ||
      cert.goals.includes('ConePins.binding') ||
      cert.hashes?.['ConePins.lean'] !== undefined ||
      cert.hashes?.['physical.json'] !== undefined) &&
      (!cert.goals.includes(cones ? 'ConePins.correct' : 'Pins.bound') ||
        cert.goals.includes(cones ? 'Pins.bound' : 'ConePins.correct') ||
        (cones &&
          (!cert.goals.includes('ConePins.binding') ||
            !cert.goals.includes('ConeBoard.checkEq'))) ||
        JSON.stringify(cert.physical) !== pins ||
        cert.hashes?.['physical.json'] !== (await hex(pins)))) ||
    cert.source !== data.source ||
    cert.hashes?.['actual.v'] !== binding.sourceSha256 ||
    cert.reference !== (include ? reference : null) ||
    cert.hashes['reference.v'] !== (include ? binding.referenceSha256 : await hex('')) ||
    JSON.stringify(cert.candidate) !==
      candidate(data.source, atInterface(data), include ? reference : undefined)[
        'candidate.json'
      ] ||
    cert.hashes['candidate.json'] !== (await hex(JSON.stringify(cert.candidate)))
  )
    throw Error('Lean 证书与本次图稿、导出或参考不匹配，请重新生成');
  return data;
}

function line(message, failed = false) {
  const node = document.createElement('div');
  node.textContent = message;
  if (failed) node.className = 'bad';
  $('Checks').append(node);
}

function check(label, result) {
  const detail = result.reason
    ? result.reason + (result.line ? '，第 ' + result.line + ' 行' : '')
    : '已核对 ' + result.checked + ' 组输入';
  line(label + '  ' + result.status + '，' + detail, result.status === 'FAIL');
}

export function clearVerification() {
  $('Verification').hidden = true;
  $('Binding').textContent = '';
  $('Checks').replaceChildren();
  $('Differences').replaceChildren();
  $('Receipt').onclick = null;
  $('ProofStatus').textContent = '';
  $('ProofDownload').hidden = true;
  $('ProofDownload').onclick = null;
}

function showPin({ selectLine, locate }, pattern, component, number, driverLine, message) {
  const row = document.createElement('div');
  row.className = 'row';
  const pin = component + '.' + number;
  const text = document.createElement('span');
  text.textContent = message;
  const jump = document.createElement('button');
  jump.textContent = '导出第 ' + driverLine + ' 行';
  jump.onclick = () => selectLine(driverLine);
  const focus = document.createElement('button');
  focus.textContent = '定位引脚 ' + pin;
  focus.onclick = () => {
    $('').close();
    locate(component, number, '反例 ' + pattern + '，' + message + '，引脚 ' + pin);
  };
  row.append(text);
  if (driverLine !== undefined) row.append(jump);
  if (number !== undefined) row.append(focus);
  $('Differences').append(row);
}

function showCounterexample({ output, inputs, actual, reference }, actions, data) {
  const driver = data.logic.ports.find(
    (p) => p.direction === 'output' && data.ports[p.name].name === output,
  ).source;
  const { component, pins } = data.origins[driver];
  const names = Object.keys(inputs);
  const high = names.filter((name) => inputs[name] === 1);
  const level = high.length > names.length / 2 ? 0 : 1;
  const exceptions = level ? high : names.filter((name) => inputs[name] === 0);
  let pattern = names.length ? '所有输入为 ' + (1 - level) : '无输入';
  if (exceptions.length)
    pattern = exceptions.join('、') + ' 为 ' + level + '，其余为 ' + (1 - level);
  line('回读反例  ' + pattern, true);
  showPin(
    actions,
    pattern,
    component,
    pins?.Y,
    data.nodes[driver].line,
    output + '  参考 ' + reference + '，导出 ' + actual + '，驱动 ' + driver,
  );
}

function setReceipt(report, download) {
  $('Receipt').onclick = () =>
    download('.verification.json', JSON.stringify(report, null, 2) + '\n');
}

export function showProof(result, actions, data) {
  const { download } = actions;
  if (result?.counterexample) {
    showCounterexample(result.counterexample, actions, data);
    setReceipt({ ...data.verification, coneCounterexample: result.counterexample }, download);
  }
  const label = $('ProofStatus');
  if (!['PROVED', 'PARTIAL'].includes(result?.status)) {
    label.textContent =
      result?.status === 'UNAVAILABLE'
        ? '本机未启用 Lean 证明'
        : '本次 Lean 核验未完成' + (result?.reason ? '，' + result.reason : '');
    if (result?.counterexample) label.textContent += '，回读发现差异';
    for (const item of result?.outputs ?? result?.certificate?.outputs ?? [])
      if (item.status === 'UNKNOWN') line(item.name + ' 未完成，' + item.reason);
    return;
  }
  const partial = result.status === 'PARTIAL';
  label.textContent = partial
    ? 'Lean 仅证明部分输出，' + (result.counterexample ? '回读发现差异' : '整图等价尚未确定')
    : result.scope === 'diagram-export-reference'
      ? 'Lean 已证明图稿、导出和参考等价'
      : 'Lean 已证明图稿与导出等价，未证明参考';
  if (result.certificate.physical && !result.certificate.outputs)
    label.textContent += '，已核对端子表与 JSON 原文';
  if (result.certificate.outputs) {
    label.textContent += result.certificate.physical
      ? '（按逻辑锥核验，已核对物理端子及端子表原文）'
      : '（按逻辑锥核验，未核对物理端子）';
    for (const item of result.certificate.outputs)
      if (item.status !== 'PROVED') line(item.name + ' 未完成，' + item.reason);
  }
  $('ProofDownload').hidden = false;
  $('ProofDownload').onclick = () =>
    download('.proof.json', JSON.stringify(result.certificate) + '\n');
}

export function showVerification(report, actions) {
  const { binding, proof, comparison, readback } = report;
  const { document: doc, view, sourceSha256 } = binding;
  const revision = doc
    ? '工程 r' + doc.revision
    : (view.asset ? '思源附件 ' + view.asset.slice(0, 8) + '，' : '') +
      (view.draft ? '草稿 ' + view.draft.slice(0, 8) : '已打开版本');
  $('Binding').textContent = revision + '  SHA-256 ' + sourceSha256.slice(0, 16) + '…';
  $('Binding').title = sourceSha256;
  setReceipt(report, actions.download);
  check('当前图稿与导出回读', readback);
  if (comparison) check('参考文件与导出回读', comparison);
  line(
    proof.status === 'MATCHED'
      ? '导出文件匹配 Lean ' + proof.lean + ' 已审归档  ' + proof.theorem
      : '导出文件未匹配 Lean 已审归档',
  );
  if (comparison?.status === 'FAIL') {
    const { inputs, left, right } = comparison.counterexample;
    const pattern = Object.entries(inputs)
      .map(([name, bit]) => name + '=' + bit)
      .join('  ');
    line('首个反例  ' + (pattern || '无输入'), true);
    for (const { output, component, pins, driverLine, reference, driver } of report.locations) {
      showPin(
        actions,
        pattern,
        component,
        pins.Y,
        driverLine,
        output +
          '  参考 ' +
          left[output] +
          '，导出 ' +
          right[output] +
          '，参考第 ' +
          reference.line +
          ' 行，驱动 ' +
          driver,
      );
    }
    if (report.changedInput) {
      const { component, pin, driverLine, expected, observed } = report.changedInput;
      const separate = report.locations.every((item) => item.driverLine !== driverLine);
      showPin(
        actions,
        pattern,
        component,
        pin,
        separate ? driverLine : undefined,
        '唯一输入差异，参考 ' +
          expected.signal +
          '=' +
          expected.value +
          '，导出 ' +
          observed.signal +
          '=' +
          observed.value,
      );
    }
  }
  $('Verification').hidden = false;
}

import { parseUniqueJson } from '../core/json-text.js';
import { clearVerification, showVerification, showProof } from './verification.js';

const $ = (id) => document.getElementById('hdl' + id);

function locations({ ports, nodes, origins }, imported) {
  const labels = new Map();
  const from = (pos) => (pos ? '  ← 原文 ' + pos.line + ':' + pos.column : '');
  for (const [id, port] of Object.entries(ports)) {
    const pos = imported?.origins[id];
    labels.set(port.line, '端口 ' + id + from(pos));
    if (port.driverLine) labels.set(port.driverLine, '输出 ' + id + from(pos?.assignment));
  }
  for (const [id, node] of Object.entries(nodes)) {
    const { pins, inputNets, net } = origins[id];
    if (!pins) labels.set(node.line, net);
    else {
      const inputs = inputNets.map((n, i) => (i === 0 ? pins.A : pins.B) + '=' + n);
      const source = imported?.ir.source.logic_units[id]?.[0];
      labels.set(
        node.line,
        id +
          '  ' +
          inputs.join('  ') +
          ' → ' +
          pins.Y +
          '=' +
          net +
          from(imported?.origins[source]),
      );
    }
  }
  return [...labels].sort(([a], [b]) => a - b);
}

function bindImport(read, accept) {
  const dialog = $('Input');
  const source = $('Text');
  const mode = $('Mode');
  const error = $('InputError');
  const apply = $('Apply');
  let original;
  let request = 0;
  function invalidate() {
    request++;
    error.textContent = '';
    apply.disabled = false;
  }
  const current = (id) => id === request && dialog.open;
  $('Read').onclick = () => {
    invalidate();
    dialog.showModal();
  };
  $('Cancel').onclick = () => dialog.close();
  dialog.onclose = invalidate;
  mode.onchange = invalidate;
  source.oninput = () => {
    original = undefined;
    invalidate();
  };
  $('Choose').onclick = () => $('VFile').click();
  $('VFile').onchange = async () => {
    const file = $('VFile').files[0];
    $('VFile').value = '';
    if (!file) return;
    invalidate();
    const id = request;
    apply.disabled = true;
    original = undefined;
    source.value = '';
    try {
      if (file.size > 1024 * 1024) throw Error('源码文件超过 1 MiB');
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await file.arrayBuffer(),
      );
      if (current(id)) {
        original = text;
        source.value = text.replace(/^\uFEFF/, '');
      }
    } catch (e) {
      if (current(id)) error.textContent = e.message;
    } finally {
      if (current(id)) apply.disabled = false;
    }
  };
  apply.onclick = async () => {
    invalidate();
    const id = request;
    apply.disabled = true;
    try {
      if (!source.value.trim()) throw Error('请填写源码或读取 .v 文件');
      const data = await read({ source: source.value, mode: mode.value });
      if (!current(id)) return;
      if (data.status !== 'PASS') throw Error('逻辑核对未通过，保留当前图稿');
      accept(data, original ?? source.value);
    } catch (e) {
      if (!current(id)) return;
      error.textContent = e.message;
      const pos = /^(\d+):(\d+) /.exec(e.message);
      if (pos) {
        const offset =
          source.value
            .split('\n')
            .slice(0, Number(pos[1]) - 1)
            .reduce((sum, line) => sum + line.length + 1, 0) +
          Number(pos[2]) -
          1;
        source.focus();
        source.setSelectionRange(offset, offset + 1);
      }
    } finally {
      if (current(id)) apply.disabled = false;
    }
  };
  return () => {
    invalidate();
    original = undefined;
    source.value = '';
    $('Read').disabled = false;
    if (dialog.open) dialog.close();
  };
}

export function bindVerilog({
  op,
  download,
  read,
  accept,
  onContractEdit,
  verify,
  locate,
  clearHighlight,
}) {
  const dialog = $('');
  const contract = $('Contract');
  const style = $('Style');
  const source = $('Source');
  const location = $('Location');
  let request = 0;
  let imported;
  let reference;
  let proof;
  function setReference(text, name) {
    reference = text;
    $('ReferenceName').textContent = name ?? '未选择参考文件';
    $('Clear').disabled = text === undefined;
  }
  const resetImport = bindImport(read, (data, original) => {
    if (!accept(data)) return;
    imported = data;
    setReference(original, '参考本次导入的 ' + data.contract.module);
    contract.value = JSON.stringify(data.contract, null, 2);
    $('SaveContract').disabled = false;
  });

  // Invalidate in-flight reads and previews on every input or diagram change.
  function invalidate() {
    request++;
    proof?.abort();
    proof = undefined;
    clearVerification();
    $('Download').disabled = true;
    $('Download').onclick = null;
    $('Preview').disabled = false;
    $('Error').textContent = '';
    $('Summary').textContent = '';
    source.value = '';
    location.replaceChildren();
    location.disabled = true;
  }
  $('Open').onclick = () => {
    clearHighlight();
    dialog.showModal();
  };
  $('Close').onclick = () => dialog.close();
  dialog.onclose = invalidate;
  function editContract() {
    invalidate();
    $('SaveContract').disabled = true;
    onContractEdit?.();
  }
  contract.oninput = editContract;
  style.onchange = invalidate;
  $('Clear').onclick = () => {
    invalidate();
    setReference();
  };
  $('Compare').onclick = () => $('Reference').click();
  $('Reference').onchange = async () => {
    const file = $('Reference').files[0];
    $('Reference').value = '';
    if (!file) return;
    invalidate();
    setReference();
    const id = request;
    $('Preview').disabled = true;
    try {
      if (file.size > 1024 * 1024) throw Error('参考源码超过 1 MiB');
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await file.arrayBuffer(),
      );
      if (id === request) setReference(text, '参考 ' + file.name);
    } catch (error) {
      if (id === request) $('Error').textContent = error.message;
    } finally {
      if (id === request) $('Preview').disabled = false;
    }
  };
  $('Import').onclick = () => $('File').click();
  $('File').onchange = async () => {
    const file = $('File').files[0];
    $('File').value = '';
    if (!file) return;
    editContract();
    contract.value = '';
    const id = request;
    try {
      if (file.size > 8 * 1024 * 1024) throw Error('接口文件过大');
      const text = await file.text();
      if (id === request) {
        contract.value = text;
        onContractEdit?.();
      }
    } catch (error) {
      if (id === request) $('Error').textContent = error.message;
    }
  };
  $('Preview').onclick = async () => {
    invalidate();
    const id = request;
    $('Preview').disabled = true;
    try {
      if (!contract.value.trim()) throw Error('请填写或读取接口 JSON');
      const options = {
        style: style.value,
        contract: parseUniqueJson(contract.value),
        reference,
      };
      const data = await verify(options);
      if (id !== request || !dialog.open) return;
      source.value = data.source;
      location.add(new Option('选择端口或器件引脚', ''));
      for (const [n, label] of locations(data, imported))
        location.add(new Option('第 ' + n + ' 行  ' + label, String(n)));
      location.disabled = false;
      const omitted = data.omittedNodeIds.length
        ? '，已省略 ' + data.omittedNodeIds.join('、')
        : '';
      $('Summary').textContent = '模块 ' + data.moduleName + omitted;
      const actions = {
        download,
        locate,
        selectLine(n) {
          location.value = String(n);
          location.onchange();
        },
      };
      showVerification(data.verification, actions);
      $('Download').onclick = () => download('.' + style.value + '.v', data.source);
      $('Download').disabled = false;
      $('SaveContract').disabled = false;
      // A proof is a second request so slow or missing Lean never blocks the
      // preview. Re-check the saved revision and every input digest on return.
      proof = new AbortController();
      $('Preview').disabled = false;
      $('ProofStatus').textContent = '正在用 Lean 核验本次导出…';
      try {
        const result = await verify(options, proof.signal);
        if (id !== request || !dialog.open) return;
        if (result.source !== data.source) throw Error('导出已更改');
        showProof(result.verification.generated, actions, data);
      } catch (error) {
        if (id !== request || !dialog.open) return;
        if (error.code === 'REVISION_CONFLICT') invalidate();
        else showProof({ status: 'UNKNOWN' }, actions, data);
      }
    } catch (error) {
      if (id === request) $('Error').textContent = error.message;
    } finally {
      if (id === request) $('Preview').disabled = false;
    }
  };
  $('SaveContract').onclick = () => download('.interface.json', contract.value + '\n');
  location.onchange = () => {
    if (!location.value) return;
    const index = Number(location.value) - 1;
    const lines = source.value.split('\n');
    const start = lines.slice(0, index).join('\n').length + (index ? 1 : 0);
    source.focus();
    source.setSelectionRange(start, start + lines[index].length);
    source.scrollTop =
      index * parseFloat(getComputedStyle(source).lineHeight) - source.clientHeight / 2;
  };
  source.onclick = () => {
    const line = source.value.slice(0, source.selectionStart).split('\n').length;
    location.value = String(line);
    if (location.selectedIndex === -1) location.value = '';
  };

  return {
    invalidate,
    reset({ keepInterface = false, restored } = {}) {
      resetImport();
      imported = undefined;
      if (!keepInterface) setReference();
      invalidate();
      $('SaveContract').disabled = true;
      if (!keepInterface) contract.value = typeof restored === 'string' ? restored : '';
      $('Open').disabled = false;
      if (dialog.open) dialog.close();
    },
    // Only the interface accompanies an embedded drawing. Validate again even
    // when the notebook supplied a matching digest. No preview or proof travels.
    async attachment() {
      if (!contract.value.trim()) return;
      try {
        const value = parseUniqueJson(contract.value);
        await op('verilog', { style: 'assign', contract: value });
        return JSON.stringify(value, null, 2);
      } catch (error) {
        throw Error('请在 Verilog 中修正或清空接口后再保存。' + error.message);
      }
    },
  };
}

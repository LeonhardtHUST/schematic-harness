import { parseUniqueJson } from '../core/json-text.js';

function locations({ ports, nodes, origins }) {
  const labels = new Map();
  for (const [id, port] of Object.entries(ports)) {
    labels.set(port.line, '端口 ' + id);
    if (port.driverLine) labels.set(port.driverLine, '输出 ' + id);
  }
  for (const [id, node] of Object.entries(nodes)) {
    const { pins, inputNets, net } = origins[id];
    if (!pins) labels.set(node.line, net);
    else {
      const inputs = inputNets.map((n, i) => (i === 0 ? pins.A : pins.B) + '=' + n);
      labels.set(node.line, id + '  ' + inputs.join('  ') + ' → ' + pins.Y + '=' + net);
    }
  }
  return [...labels].sort(([a], [b]) => a - b);
}

export function bindVerilog(op, download) {
  const $ = (id) => document.getElementById('hdl' + id);
  const dialog = $('');
  const contract = $('Contract');
  const style = $('Style');
  const source = $('Source');
  const location = $('Location');
  let request = 0;

  // Invalidate in-flight reads and previews on every input or diagram change.
  function invalidate() {
    request++;
    $('Download').disabled = true;
    $('Preview').disabled = false;
    $('Error').textContent = '';
    $('Summary').textContent = '';
    source.value = '';
    location.replaceChildren();
    location.disabled = true;
  }
  $('Open').onclick = () => dialog.showModal();
  $('Close').onclick = () => dialog.close();
  dialog.onclose = invalidate;
  contract.oninput = invalidate;
  style.onchange = invalidate;
  $('Import').onclick = () => $('File').click();
  $('File').onchange = async () => {
    const file = $('File').files[0];
    $('File').value = '';
    if (!file) return;
    invalidate();
    contract.value = '';
    const id = request;
    try {
      if (file.size > 8 * 1024 * 1024) throw Error('接口文件过大');
      const text = await file.text();
      if (id === request) contract.value = text;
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
      const data = await op('verilog', {
        style: style.value,
        contract: parseUniqueJson(contract.value),
      });
      if (id !== request || !dialog.open) return;
      source.value = data.source;
      location.add(new Option('选择端口或器件引脚', ''));
      for (const [n, label] of locations(data))
        location.add(new Option('第 ' + n + ' 行  ' + label, String(n)));
      location.disabled = false;
      const omitted = data.omittedNodeIds.length
        ? '，已省略 ' + data.omittedNodeIds.join('、')
        : '';
      $('Summary').textContent = '模块 ' + data.moduleName + omitted;
      $('Download').disabled = false;
    } catch (error) {
      if (id === request) $('Error').textContent = error.message;
    } finally {
      if (id === request) $('Preview').disabled = false;
    }
  };
  $('Download').onclick = () => download('.' + style.value + '.v', source.value);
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

  return () => {
    invalidate();
    contract.value = '';
    $('Open').disabled = false;
    if (dialog.open) dialog.close();
  };
}

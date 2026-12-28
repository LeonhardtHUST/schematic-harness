import { checkDesignBinding, designFormat } from '../hdl/design-binding.js';
export { checkDesignBinding };

const $ = (id) => document.getElementById('design' + id);

export function bindDesign({ client, loadDiagram, context, download }) {
  const dialog = $('');
  let task, original;
  const status = (message, bad = false) => {
    $('Status').textContent = message;
    $('Status').classList.toggle('bad', bad);
  };
  function invalidate() {
    task?.abort();
    task = undefined;
    for (const name of ['Download', 'IR']) {
      $(name).hidden = true;
      $(name).onclick = null;
    }
    $('Apply').disabled = false;
    $('Verify').disabled = $('Mode').value === 'ir';
    status('');
  }
  function start() {
    invalidate();
    task = new AbortController();
    $('Apply').disabled = $('Verify').disabled = true;
    return task.signal;
  }
  function ready(signal) {
    if (signal.aborted) return;
    $('Apply').disabled = false;
    $('Verify').disabled = $('Mode').value === 'ir';
  }
  $('Open').onclick = () => dialog.showModal();
  $('Close').onclick = () => dialog.close();
  dialog.onclose = invalidate;
  for (const key of ['Top', 'Params', 'Mode', 'Kind']) $(key).oninput = invalidate;
  $('Text').oninput = () => {
    original = undefined;
    invalidate();
  };
  $('Choose').onclick = () => $('File').click();
  $('File').onchange = async () => {
    const file = $('File').files[0];
    $('File').value = '';
    if (!file) return;
    const signal = start();
    try {
      if (file.size > 1024 * 1024) throw Error('源码超过 1 MiB');
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await file.arrayBuffer(),
      );
      if (signal.aborted) return;
      // A textarea normalizes CRLF. Keep the file verbatim until edited.
      original = text;
      $('Text').value = text;
    } catch (e) {
      if (!signal.aborted) status(e.message, true);
    } finally {
      ready(signal);
    }
  };
  async function verify(map) {
    const spec = {
      source: original ?? $('Text').value,
      kind: $('Kind').value,
      top: $('Top').value.trim(),
      params: $('Params')
        .value.split(/[\s,]+/)
        .filter(Boolean),
      mode: $('Mode').value,
    };
    let signal = start();
    try {
      if (!spec.top || !spec.source.trim()) throw Error('请填写源码和顶层模块名');
      let summary = '',
        target,
        instances;
      if (map) {
        status('正在展开并检查接线…');
        const preview = await client.mapDesign(spec, signal);
        if (signal.aborted || !dialog.open) return;
        if (preview.diagram) {
          if (!loadDiagram(preview, spec.top)) {
            invalidate();
            return;
          }
          signal = start();
        }
        target = preview.target;
        instances = preview.instances;
        summary = preview.gates + ' 个门，' + preview.registers + ' 个状态位。';
        $('IR').hidden = false;
        $('IR').onclick = () => download('.' + spec.top + '.ir.json', JSON.stringify(target));
      }
      const { diagram, doc } = spec.mode === 'ir' ? { diagram: null, doc: null } : context();
      const title =
        spec.top +
        '，' +
        (doc?.asset
          ? '笔记附件 ' + doc.asset.slice(0, 8)
          : doc
            ? '工程 r' + doc.revision
            : diagram
              ? '当前草稿'
              : '仅源码') +
        '。' +
        summary;
      status(title + '正在用 Lean 核验…');
      const result = await client.verifyDesign(spec, diagram ?? undefined, doc, signal);
      if (signal.aborted || !dialog.open) return;
      if (result.status !== 'PROVED') {
        status(
          title +
            (result.status === 'UNAVAILABLE' ? '本机未启用 Lean' : '未完成核验，' + result.reason),
          true,
        );
        return;
      }
      const cert = result.certificate;
      if (cert?.format !== designFormat) throw Error('证明缺少 JSON 解码核验');
      await checkDesignBinding(cert, spec, diagram, doc, target, instances ?? result.instances);
      if (signal.aborted || !dialog.open) return;
      const scope =
        cert.scope === 'source-ir-pins'
          ? '源码、时序 IR 原文与图稿引脚的轨迹一致'
          : diagram
            ? '源码与 IR 等价，图稿另由映射器核对'
            : '源码与 IR 等价，未核验图稿';
      status(title + 'PROVED。' + scope + '。' + cert.binding.options.slice(0, 16) + '…');
      $('Download').hidden = false;
      $('Download').onclick = () =>
        download('.' + spec.top + '.design.json', JSON.stringify(cert) + '\n');
    } catch (e) {
      if (!signal.aborted)
        status(e.code === 'REVISION_CONFLICT' ? '版本已更新，请重开图稿' : e.message, true);
    } finally {
      ready(signal);
    }
  }
  $('Apply').onclick = () => verify(true);
  $('Verify').onclick = () => verify(false);
  return { invalidate };
}

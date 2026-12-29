import { prepareFonts } from '../editor/fonts/index.js';
import { createClient } from '../client/index.js';
import { mountEditor } from '../editor/index.js';
import { prepare } from '../editor/model.js';
import { parseUniqueJson } from '../core/json-text.js';
import { crossingDetails, gateStyles, reviewGates } from './symbols.js';
import { bindDesign } from './design.js';
import { bindVerilog } from './verilog.js';
import { checkBinding } from './verification.js';
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const embedded = params.get('embed') === 'siyuan' && window.parent !== window;
const client = createClient(location.origin);
const call = client.call;
let project,
  editor,
  record = {},
  dirty = false,
  epoch = 0,
  styleEpoch = 0,
  stream,
  reader,
  hostOrigin,
  pendingSave;
const symbols = gateStyles($('gateStyles'), $('preset'), (styles) => editor?.setStyles(styles));
$('preset').onchange = () => {
  styleEpoch++;
  if (project) symbols.refresh(project.ir);
};
$('backend').onchange = () => {
  styleEpoch++;
};
$('gateStyles').onchange = () => {
  styleEpoch++;
  symbols.apply();
};
const panels = ['library', 'inspector'];
const compact = matchMedia('(max-width: 1010px)');
const narrow = matchMedia('(max-width: 1270px)');
function reveal(id, visible) {
  $(id).hidden = !visible;
  $(id + 'Toggle').setAttribute('aria-expanded', String(visible));
}
function adapt() {
  reveal('library', !compact.matches);
  reveal('inspector', !narrow.matches);
}
adapt();
for (const mode of [compact, narrow]) mode.addEventListener('change', adapt);
function dismissPanel() {
  for (const id of panels) {
    if (!$(id).hidden && (compact.matches || (id === 'inspector' && narrow.matches))) {
      reveal(id, false);
      $(id + 'Toggle').focus();
    }
  }
}
for (const id of [...panels, 'result']) {
  $(id + 'Toggle').onclick = () => {
    const show = $(id).hidden;
    if (compact.matches && id !== 'result') dismissPanel();
    reveal(id, show);
    if (show) $(id).querySelector('input,select,button')?.focus();
  };
}
document.querySelector('article').addEventListener('pointerdown', dismissPanel);
document.addEventListener('keydown', (event) => {
  if (event.isComposing || document.querySelector('dialog[open]')) return;
  if (event.key === 'Escape') dismissPanel();
  if (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 's'
  ) {
    event.preventDefault();
    if (!event.repeat && project) $('save').click();
  }
});
$('openFile').onclick = () => $('file').click();
const output = (value, bad = false, structured = typeof value !== 'string') => {
  reveal('result', true);
  $('result').scrollTop = 0;
  $('result').classList.toggle('bad', bad);
  $('result').classList.toggle('structured', structured);
  $('result').textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
};
function wrap(fn) {
  return async () => {
    try {
      await fn();
    } catch (error) {
      if ($('json').open) {
        $('irError').textContent = error.message;
        return;
      }
      output([error.code, error.message].filter(Boolean).join('  '), true);
      if (error.status === 401 && error.code === 'PAIR_REQUIRED') $('login').showModal();
    }
  };
}
const on = (id, fn) => ($(id).onclick = wrap(fn));
const op = (action, options, ir = project.ir) => client.operate(action, ir, options);
const verilog = bindVerilog({
  op,
  download,
  clearHighlight: () => editor.clearHighlight(),
  locate: (part, pin, message) => {
    dismissPanel();
    if (!editor.locatePin(part, pin, message)) output('当前图稿中找不到引脚', true);
  },
  async verify(options, proofSignal) {
    const version = epoch;
    const ir = project.ir;
    const document =
      !embedded && record.id && !dirty ? { id: record.id, revision: record.revision } : undefined;
    const { style, contract, reference } = options;
    if (document && stream?.readyState !== EventSource.OPEN)
      throw Error('修订通知尚未连接，请稍后重新生成');
    const data = document
      ? await client.verifyDocument(
          document.id,
          { revision: document.revision, ...options, ...(proofSignal && { prove: true }) },
          proofSignal,
        )
      : proofSignal
        ? await client.prove(ir, options, proofSignal)
        : await op('verilog', { style, contract, verify: { reference } });
    const verified = await checkBinding(data, ir, options, document);
    current(version);
    if (!document)
      verified.verification.binding.view = {
        ...(record.asset && { asset: record.asset }),
        ...((dirty || !record.asset) && { draft: crypto.randomUUID() }),
      };
    return verified;
  },
  onContractEdit: embedded ? markDirty : undefined,
  read: (options) => client.operate('import_verilog', undefined, options),
  accept({ ir, contract }) {
    const data = { title: contract.module.slice(0, 120), project: prepare({ ir }) };
    // Check the actual save envelope with the server's JSON limits before
    // discarding the current drawing, including the generated layout.
    const serialized = JSON.stringify({
      ...data,
      revision: 0,
      ...(embedded && { verilogInterface: JSON.stringify(contract, null, 2) }),
    });
    try {
      if (new TextEncoder().encode(serialized).length > 8 * 1024 * 1024) throw Error();
      parseUniqueJson(serialized);
    } catch {
      throw Error('生成图稿超过保存上限，保留当前图稿');
    }
    if (!discard()) return false;
    load(data, true);
    output(
      '已导入 ' +
        contract.module +
        '，共 ' +
        ir.components.length +
        ' 个器件。组合逻辑核对通过。请在 Verilog 中下载接口或预览源码。',
    );
    return true;
  },
});
const design = bindDesign({
  client,
  download,
  loadDiagram({ diagram, contract }, top) {
    const data = { title: top.slice(0, 120), project: prepare({ ir: diagram }) };
    const serialized = JSON.stringify({ ...data, revision: 0 });
    if (new TextEncoder().encode(serialized).length > 8 * 1024 * 1024)
      throw Error('生成图稿超过保存上限');
    parseUniqueJson(serialized);
    if (!discard()) return false;
    load(data, true, contract && JSON.stringify(contract, null, 2));
    return true;
  },
  context() {
    const doc =
      !embedded && record.id && !dirty ? { id: record.id, revision: record.revision } : null;
    if (doc && stream?.readyState !== EventSource.OPEN) throw Error('修订通知尚未连接，请稍后重试');
    return {
      diagram: project.ir,
      doc: embedded && record.asset && !dirty ? { asset: record.asset } : doc,
    };
  },
});
function invalidateProofs() {
  verilog.invalidate();
  design.invalidate();
}
function button(label, action) {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = wrap(action);
  return b;
}
function line(value) {
  const p = document.createElement('div');
  p.textContent = value;
  return p;
}
function current(version, style = styleEpoch) {
  if (style !== styleEpoch) throw Error('输出设置已更改，请重新生成');
  if (epoch !== version) throw Error('图稿已更改，请重新操作');
}
function discard() {
  return !dirty || confirm('放弃未保存的修改？');
}
function state() {
  for (const b of $('list').children) {
    if (b.dataset.id === record.id) b.setAttribute('aria-current', 'true');
    else b.removeAttribute('aria-current');
  }
  $('state').textContent =
    (record.revision ? 'r' + record.revision + '  ' : '') + (dirty ? '未保存' : '就绪');
}
async function confirmReview(crossingId, resolution) {
  const version = epoch;
  const abstractGates = [...$('crossings').querySelectorAll('input[data-gate]:checked')].map(
    (input) => input.dataset.gate,
  );
  const keepFamilies = [...$('crossings').querySelectorAll('input[data-family]:checked')].map(
    (input) => input.dataset.family,
  );
  const note = prompt(
    crossingId
      ? '请填写人工复核依据'
      : '请核对原图中的器件、引脚及连线并填写依据。\nCheck components, pins and wiring against the image. Enter your review notes.',
  );
  if (!note?.trim()) return;
  const draft = { ...project.ir };
  if (draft.provenance?.reader && !['provisional', 'draft'].includes(draft.read_status)) {
    draft.read_status = 'provisional';
    delete draft.revision_state;
  }
  const { revision_state: state } = await op('validate', {}, draft);
  current(version);
  if (!state) throw Error('请先解决图稿错误 / Resolve diagram errors first');
  const review = { expectedRevision: state.revision, expectedHash: state.hash, note };
  if (!crossingId && abstractGates.length) review.abstractGates = abstractGates;
  if (!crossingId && keepFamilies.length) review.keepFamilies = keepFamilies;
  const ir = { ...draft, revision_state: state };
  const result = crossingId
    ? await op(
        'confirm_crossing',
        {
          crossingConfirmation: {
            ...review,
            crossingId,
            resolution,
            evidence: { kind: 'user-confirmation', note },
          },
        },
        ir,
      )
    : await op('confirm_reading', { readingConfirmation: review }, ir);
  current(version);
  mount({ ...project, ir: { ...result.ir, revision_state: result.revision_state } }, true);
}
function update(next, changed, options) {
  verilog.reset(options);
  design.invalidate();
  $('designOpen').disabled = false;
  epoch++;
  symbols.refresh(
    next.ir,
    !options?.resetStyles && project?.ir.document_id === next.ir.document_id,
  );
  project = next;
  dirty = changed;
  state();
  $('nets').replaceChildren(
    ...Object.entries(project.ir.nets).map(([net, v]) =>
      line(net + (v.spice_ground ? ' (SPICE 0)' : '')),
    ),
  );
  const list = project.ir.observations.crossings;
  $('crossings').replaceChildren(
    ...list.map((c) => {
      const row = line(c.id + '  ' + c.resolution);
      row.append(crossingDetails(c));
      for (const [choice, label] of [
        ['connected', '连接'],
        ['disconnected', '断开'],
      ])
        row.append(button(label, () => confirmReview(c.id, choice)));
      return row;
    }),
  );
  if (!list.length) $('crossings').textContent = '无交点记录';
  if (project.ir.provenance?.reader) {
    const label = ['provisional', 'draft'].includes(project.ir.read_status)
      ? '确认读图 / Confirm reading'
      : '重新复核 / Review again';
    reviewGates($('crossings'), project.ir);
    $('crossings').append(button(label, () => confirmReview()));
  }
}
function mount(next, changed = false, restored, resetStyles = false) {
  const prepared = prepare(next);
  editor = mountEditor($('canvas'), {
    project: prepared,
    onChange: (p) =>
      update(p, true, {
        keepInterface: embedded && JSON.stringify(p.ir) === JSON.stringify(project.ir),
      }),
  });
  update(prepared, changed, { restored, resetStyles });
  output('已载入图稿，共 ' + prepared.ir.components.length + ' 个器件');
}
function load(data, changed = false, restored) {
  mount(data.project, changed, restored, true);
  record = data;
  $('title').value = data.title;
  state();
  dismissPanel();
  if (!embedded) history.replaceState(null, '', data.id ? '/?id=' + data.id : '/');
}
const blank = () => ({
  ir: {
    ir_version: 'schematic-ir/1.0',
    document_id: crypto.randomUUID(),
    read_status: 'born-digital',
    source: { kind: 'generated' },
    interpretation: { detected_families: [], crossing_convention: 'unknown' },
    components: [],
    nets: {},
    observations: { wires: [], crossings: [] },
  },
  layout: {},
});
async function open(id) {
  const version = epoch,
    data = await client.get(id);
  current(version);
  load(data);
}
async function list() {
  const items = await client.list();
  $('list').replaceChildren(
    ...items.map((item) => {
      const b = button(item.title + '  r' + item.revision, () => discard() && open(item.id));
      b.dataset.id = item.id;
      b.title = b.textContent;
      return b;
    }),
  );
  state();
  return items;
}
async function preview() {
  const version = epoch,
    style = styleEpoch;
  const rendered = await op('render', {
    ...symbols.options(),
    backend: 'svg',
    layout: project.layout,
  });
  current(version, style);
  const svg = await prepareFonts(rendered.svg);
  current(version, style);
  return svg;
}
async function save(copy = false) {
  invalidateProofs();
  editor.clearHighlight();
  const version = epoch;
  if (embedded) {
    if (!hostOrigin || pendingSave !== undefined) throw Error('等待思源连接或保存完成');
    pendingSave = version;
    try {
      const verilogInterface = await verilog.attachment();
      current(version);
      const svg = await preview();
      current(version);
      parent.postMessage({ type: 'schematic:save', project, svg, verilogInterface }, hostOrigin);
    } catch (error) {
      pendingSave = undefined;
      throw error;
    }
    return;
  }
  const data = await client.save({
    id: copy ? undefined : record.id,
    revision: copy ? 0 : record.revision,
    title: $('title').value,
    project,
  });
  if (epoch !== version) {
    output('旧版本已保存，当前更改尚未提交。请另存副本。', true);
    return;
  }
  invalidateProofs();
  record = data;
  dirty = false;
  state();
  history.replaceState(null, '', '/?id=' + data.id);
  await list();
  output('已保存版本 r' + data.revision);
}
function download(ext, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text]));
  a.download = $('title').value + ext;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function imported(data) {
  if (data.format && data.format !== 'schematic-project/1') throw Error('不支持的工程版本');
  const p = data.ir ? data : { ir: data, layout: {} };
  return { ir: p.ir, layout: p.layout ?? {} };
}
async function check(p) {
  const result = await op('validate', {}, p.ir);
  if (!result.ir) throw Error(result.errors?.join('  ') || '无效 IR');
  return p;
}
function markDirty() {
  epoch++;
  dirty = true;
  state();
}
$('title').oninput = () => {
  invalidateProofs();
  editor.clearHighlight();
  markDirty();
};
on('new', () => discard() && load({ title: '未命名图稿', project: blank() }, true));
async function sample() {
  const version = epoch;
  const { examples } = await client.operate('examples');
  current(version);
  load({ title: 'RC 低通滤波器', project: { ir: examples[0].ir, layout: {} } });
}
on('sample', () => discard() && sample());
on('save', async () => {
  $('save').disabled = true;
  try {
    await save();
  } finally {
    $('save').disabled = false;
  }
});
on('copy', () => save(true));
on('invite', async () => {
  if (!record.id || dirty) throw Error('请先保存当前图稿');
  const version = epoch,
    { code } = await call('invite', { id: record.id });
  current(version);
  prompt('把连接码粘贴到 DSH 原理图面板。它只能打开这份图稿，两分钟内有效，用一次就失效。', code);
});
on('download', () =>
  download(
    '.schematic.json',
    JSON.stringify({ format: 'schematic-project/1', ...project }, null, 2),
  ),
);
on('svg', async () => download('.svg', await preview()));
$('file').onchange = wrap(async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file || !discard()) return;
  if (file.size > 8 * 1024 * 1024) throw Error('文件过大');
  const version = epoch,
    p = await check(imported(JSON.parse(await file.text())));
  current(version);
  load({ title: file.name.replace(/(\.schematic)?\.json$/, ''), project: p }, true);
});
on('draw', async () => {
  if (!discard()) return;
  const version = epoch;
  const { ir } = await client.operate('draw_text', undefined, { text: $('source').value });
  current(version);
  load({ title: ir.document_id, project: { ir, layout: {} } }, true);
});
on('ir', () => {
  $('irError').textContent = '';
  $('raw').value = JSON.stringify(project.ir, null, 2);
  $('json').showModal();
});
on('cancelIr', () => $('json').close());
on('apply', async () => {
  const version = epoch;
  const original = $('raw').value;
  const p = await check({ ...project, ir: JSON.parse(original) });
  current(version);
  if (!$('json').open || $('raw').value !== original) return;
  mount(p, true);
  $('json').close();
});
for (const b of document.querySelectorAll('[data-action]'))
  b.onclick = wrap(async () => {
    const version = epoch,
      data = await op(b.dataset.action);
    current(version);
    output(data.csv ?? data.netlist ?? data, false, true);
  });
function renderOptions() {
  return { layout: project.layout, backend: $('backend').value, ...symbols.options() };
}
on('generate', async () => {
  const version = epoch,
    style = styleEpoch,
    data = await op('render', renderOptions());
  current(version, style);
  output(data.source ?? data.report, false, true);
  if (data.svg) {
    const svg = await prepareFonts(data.svg);
    current(version, style);
    const img = new Image();
    img.alt = '原理图预览';
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => URL.revokeObjectURL(img.src);
    $('result').prepend(img);
  }
  if (data.source) download(data.format === 'py' ? '.py' : '.tex', data.source);
});
async function execute(mode) {
  const options = mode === 'render' ? renderOptions() : {};
  const version = epoch,
    style = mode === 'render' ? styleEpoch : undefined;
  const { grant, ...facts } = await op('confirm_execution', { ...options, mode });
  current(version, style);
  if (!confirm('仅执行本次任务？\n' + JSON.stringify(facts, null, 2))) return;
  const data = await op(mode + '_execute', { ...options, grant });
  current(version, style);
  output(data);
}
on('run', () => execute('render'));
on('op', () => execute('simulate'));
async function auth() {
  const { configured, authenticated } = await call('auth/status');
  if (!configured) {
    $('auth').textContent = '尚未配置模型网关';
    return;
  }
  if (!authenticated) {
    $('auth').replaceChildren(button('使用 OIDC 登录', () => location.assign('/api/auth/login')));
    return;
  }
  $('auth').replaceChildren(
    button('退出登录', async () => {
      await call('auth/logout', {});
      location.reload();
    }),
  );
  const models = await call('models');
  $('models').replaceChildren(...models.map((id) => new Option(id, id)));
  $('reader').hidden = false;
}
on('cancel', () => reader?.abort());
on('read', async () => {
  const file = $('image').files[0],
    model = $('models').value;
  if (!file || file.size > 5242880 || !model) throw Error('请选择模型和不超过 5 MiB 的图片');
  if (!discard() || !confirm('将原始图片（含元数据）发送至 ' + model + '？')) return;
  const version = epoch;
  reader?.abort();
  const control = (reader = new AbortController());
  $('read').disabled = true;
  $('cancel').disabled = false;
  output('正在识别图片…');
  try {
    const image = await new Promise((resolve, reject) => {
      const f = new FileReader();
      f.onload = () => resolve(f.result);
      f.onerror = () => reject(f.error);
      f.readAsDataURL(file);
    });
    const ir = await call('reader', { model, image }, control.signal);
    current(version);
    load({ title: file.name, project: { ir, layout: {} } }, true);
    output('请核对器件和连线，尤其是导线交点。');
  } catch (error) {
    if (control.signal.aborted) output('已取消识别');
    else throw error;
  } finally {
    $('read').disabled = false;
    $('cancel').disabled = true;
  }
});
function assetVersion(data) {
  return typeof data.asset === 'string' && /^[0-9a-f-]{36}$/.test(data.asset)
    ? data.asset
    : undefined;
}
async function start() {
  if (embedded) {
    document.body.classList.add('embed');
    $('save').textContent = '保存至笔记';
    window.onmessage = (event) => {
      if (
        event.source !== parent ||
        !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(event.origin) ||
        (hostOrigin && hostOrigin !== event.origin)
      )
        return;
      hostOrigin = event.origin;
      if (event.data?.type === 'schematic:open' && discard())
        wrap(async () => {
          const version = epoch;
          const p = event.data.project ?? blank();
          if (p.ir.components.length) await check(p);
          current(version);
          load(
            { title: p.ir.document_id, project: p, asset: assetVersion(event.data) },
            false,
            event.data.verilogInterface,
          );
        })();
      if (event.data?.type === 'schematic:saved') {
        invalidateProofs();
        editor.clearHighlight();
        if (!event.data.error && epoch === pendingSave) {
          record.asset = assetVersion(event.data);
          dirty = false;
          state();
        }
        pendingSave = undefined;
        output(event.data.error || '已保存至笔记', !!event.data.error);
      }
    };
    parent.postMessage({ type: 'schematic:ready' }, '*');
    return;
  }
  const session = await call('session');
  $('runs').hidden = !session.execution;
  await list();
  const id = new URLSearchParams(location.search).get('id');
  if (id) await open(id);
  else await sample();
  stream?.close();
  stream = new EventSource('/api/events');
  const invalidateRevision = () => {
    invalidateProofs();
    editor.clearHighlight();
  };
  // The service has no event backlog. Discard results while disconnected and
  // reconcile on every open, including a reconnect after a missed revision.
  const reconcile = wrap(async () => {
    const items = await list();
    if (items.some((row) => row.id === record.id && row.revision > record.revision)) {
      invalidateRevision();
      if (dirty) output('已有更新版本，请另存副本或重新打开。', true);
      else await open(record.id);
    }
  });
  stream.onerror = () => {
    if (record.id) invalidateRevision();
  };
  stream.onopen = reconcile;
  stream.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (record.id === data.id && data.revision > record.revision) invalidateRevision();
    reconcile();
  };
  await auth();
}
$('code').onkeydown = (event) => {
  if (event.key === 'Enter') $('pair').click();
};
$('pair').onclick = async (event) => {
  event.preventDefault();
  $('pair').disabled = true;
  $('error').textContent = '';
  try {
    await client.pair($('code').value.trim(), embedded ? 'siyuan' : 'local');
    $('code').value = '';
    $('login').close();
    await start();
  } catch (error) {
    $('error').textContent = error.message;
    output(error.message, true);
  } finally {
    $('pair').disabled = false;
  }
};
$('login').oncancel = (e) => e.preventDefault();
window.onbeforeunload = (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = true;
  }
};
if (embedded) $('login').showModal();
else wrap(start)();

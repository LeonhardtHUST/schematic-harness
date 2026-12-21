import { createClient } from '../client/index.js';
import { mountEditor } from '../editor/index.js';
import { prepare } from '../editor/model.js';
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
  stream,
  reader,
  hostOrigin,
  pendingSave;
const output = (value, bad = false) => {
  $('result').classList.toggle('bad', bad);
  $('result').textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
};
function wrap(fn) {
  return async () => {
    try {
      await fn();
    } catch (error) {
      output([error.code, error.message].filter(Boolean).join(' · '), true);
      if (error.status === 401 && error.code === 'PAIR_REQUIRED') $('login').showModal();
    }
  };
}
const on = (id, fn) => ($(id).onclick = wrap(fn));
const op = (action, options, ir = project.ir) => client.operate(action, ir, options);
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
function current(version) {
  if (epoch !== version) throw Error('图稿已更改，请重新操作');
}
function discard() {
  return !dirty || confirm('放弃未保存的修改？');
}
function state() {
  $('state').textContent =
    (record.revision ? 'r' + record.revision + ' · ' : '') + (dirty ? '未保存' : '就绪');
}
function update(next, changed) {
  epoch++;
  project = next;
  dirty = changed;
  state();
  $('nets').replaceChildren(
    ...Object.entries(project.ir.nets).map(([net, v]) =>
      line(net + (v.spice_ground ? ' · GND' : '')),
    ),
  );
  const list = project.ir.observations.crossings;
  $('crossings').replaceChildren(
    ...list.map((c) => {
      const row = line(c.id + ' · ' + c.resolution);
      for (const [choice, label] of [
        ['connected', '连接'],
        ['disconnected', '断开'],
      ])
        row.append(
          button(label, async () => {
            const version = epoch;
            const note = prompt('请填写人工复核依据');
            if (!note?.trim()) return;
            const { revision_state: s } = await op('validate');
            current(version);
            const crossingConfirmation = {
              expectedRevision: s.revision,
              expectedHash: s.hash,
              crossingId: c.id,
              resolution: choice,
              note,
              evidence: { kind: 'user-confirmation', note },
            };
            const result = await op('confirm_crossing', { crossingConfirmation });
            current(version);
            mount(
              { ...project, ir: { ...result.ir, revision_state: result.revision_state } },
              true,
            );
          }),
        );
      return row;
    }),
  );
  if (!list.length) $('crossings').textContent = '无交点记录';
}
function mount(next, changed = false) {
  const prepared = prepare(next);
  editor = mountEditor($('canvas'), { project: prepared, onChange: (p) => update(p, true) });
  update(prepared, changed);
  output('图稿已载入 · ' + prepared.ir.components.length + ' 个器件');
}
function load(data, changed = false) {
  mount(data.project, changed);
  record = data;
  $('title').value = data.title;
  state();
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
    ...items.map((item) =>
      button(item.title + ' · r' + item.revision, () => discard() && open(item.id)),
    ),
  );
}
async function preview() {
  const version = epoch;
  const preset = $('preset').value;
  await op('render', { backend: 'svg', preset });
  if (preset !== $('preset').value) throw Error('预设已更改，请重新导出');
  current(version);
  return editor.svg();
}
async function save(copy = false) {
  const version = epoch;
  if (embedded) {
    if (!hostOrigin || pendingSave !== undefined) throw Error('等待思源连接或保存完成');
    const svg = await preview();
    pendingSave = version;
    parent.postMessage({ type: 'schematic:save', project, svg }, hostOrigin);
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
  record = data;
  dirty = false;
  state();
  history.replaceState(null, '', '/?id=' + data.id);
  await list();
  output('已保存 · r' + data.revision);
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
  if (!result.ir) throw Error(result.errors?.join(' · ') || '无效 IR');
  return p;
}
$('title').oninput = () => {
  epoch++;
  dirty = true;
  state();
};
on('new', () => discard() && load({ title: '未命名图稿', project: blank() }, true));
async function sample() {
  const version = epoch;
  const { examples } = await client.operate('examples');
  current(version);
  load({ title: 'RC 低通滤波器', project: { ir: examples[0].ir, layout: {} } });
}
on('sample', () => discard() && sample());
on('save', () => save());
on('copy', () => save(true));
on('invite', async () => {
  if (!record.id || dirty) throw Error('请先保存当前图稿');
  const version = epoch,
    { code } = await call('invite', { id: record.id });
  current(version);
  prompt('粘贴至 DSH 原理图面板，仅授权此图稿。两分钟内有效，仅可用一次。', code);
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
  $('raw').value = JSON.stringify(project.ir, null, 2);
  $('json').showModal();
});
on('cancelIr', () => $('json').close());
on('apply', async () => {
  const version = epoch;
  $('json').close();
  const p = await check({ ...project, ir: JSON.parse($('raw').value) });
  current(version);
  mount(p, true);
});
for (const b of document.querySelectorAll('[data-action]'))
  b.onclick = wrap(async () => {
    const version = epoch,
      data = await op(b.dataset.action);
    current(version);
    output(data.csv ?? data.netlist ?? data);
  });
function renderOptions() {
  return { backend: $('backend').value, preset: $('preset').value };
}
on('generate', async () => {
  const version = epoch,
    data = await op('render', renderOptions());
  current(version);
  output(data.source ?? data.report);
  if (data.svg) {
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([data.svg], { type: 'image/svg+xml' }));
    img.onload = () => URL.revokeObjectURL(img.src);
    $('result').prepend(img);
  } else download(data.format === 'py' ? '.py' : '.tex', data.source);
});
async function execute(mode) {
  const options = mode === 'render' ? renderOptions() : {};
  const version = epoch;
  const { grant, ...facts } = await op('confirm_execution', { ...options, mode });
  current(version);
  if (!confirm('仅执行本次任务？\n' + JSON.stringify(facts, null, 2))) return;
  const data = await op(mode + '_execute', { ...options, grant });
  current(version);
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
  const image = await new Promise((resolve, reject) => {
    const f = new FileReader();
    f.onload = () => resolve(f.result);
    f.onerror = () => reject(f.error);
    f.readAsDataURL(file);
  });
  const ir = await call('reader', { model, image }, control.signal);
  current(version);
  load({ title: file.name, project: { ir, layout: {} } }, true);
  output('识图结果待人工复核');
});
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
          const p = event.data.project ?? blank();
          if (p.ir.components.length) await check(p);
          load({ title: p.ir.document_id, project: p });
        })();
      if (event.data?.type === 'schematic:saved') {
        if (!event.data.error && epoch === pendingSave) {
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
  stream.onmessage = (event) =>
    wrap(async () => {
      const data = JSON.parse(event.data);
      await list();
      if (record.id === data.id && data.revision > record.revision) {
        if (dirty) output('已有更新版本，请另存副本或重新打开。', true);
        else await open(record.id);
      }
    })();
  await auth();
}
$('code').onkeydown = (event) => {
  if (event.key === 'Enter') $('pair').click();
};
$('pair').onclick = async (event) => {
  event.preventDefault();
  try {
    await client.pair($('code').value.trim(), embedded ? 'siyuan' : 'local');
    $('code').value = '';
    $('login').close();
    await start();
  } catch (error) {
    $('error').textContent = error.message;
    output(error.message, true);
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

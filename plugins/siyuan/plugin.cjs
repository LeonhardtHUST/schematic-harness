const { Plugin, openTab, showMessage } = require('siyuan');
const ORIGIN = 'http://127.0.0.1:47831';
const ASSETS = 'assets/schematic-harness/';
const SOURCE = /^assets\/schematic-harness\/[a-f0-9-]{36}\.schematic\.json$/;
const BLOCK = /^\d{14}-[a-z0-9]{7}$/;
const safeSource = (path) => typeof path === 'string' && SOURCE.test(path);
const assetVersion = (path) =>
  safeSource(path) ? path.slice(ASSETS.length, -'.schematic.json'.length) : undefined;
const report = (error) => showMessage(error.message, 5000, 'error');

async function request(route, body) {
  const form = body instanceof FormData;
  const response = await fetch('/api/' + route, {
    method: 'POST',
    redirect: 'error',
    headers: form ? {} : { 'Content-Type': 'application/json' },
    body: form ? body : JSON.stringify(body),
  });
  if (!response.ok) throw Error('思源请求失败 ' + response.status);
  const result = await response.json();
  if (route === 'file/getFile') return result;
  if (result.code !== 0) throw Error('思源操作失败 ' + route);
  return result.data;
}
function projectData(value) {
  if (
    value?.ir?.ir_version !== 'schematic-ir/1.0' ||
    !Array.isArray(value.ir.components) ||
    !value.ir.nets
  )
    throw Error('无法读取原理图');
  const project = { ir: value.ir, layout: value.layout ?? {} };
  if (JSON.stringify(project).length > 8 * 1024 * 1024) throw Error('原理图过大');
  return project;
}
async function readSource(path) {
  if (!safeSource(path)) throw Error('源文件路径无效');
  const record = await request('file/getFile', { path: '/data/' + path });
  const project = projectData(record);
  const text = record.verilog?.text;
  // Detect a mismatched attachment. This is not a proof or a signature.
  const matches =
    typeof text === 'string' &&
    text.length <= 8 * 1024 * 1024 &&
    record.verilog.sha256 === (await sha256(JSON.stringify([project.ir, text])));
  return {
    project,
    verilogInterface: matches ? text : undefined,
    mismatch: record.verilog !== undefined && !matches,
    previous: safeSource(record.previous) ? record.previous : null,
  };
}
async function writeAsset(path, data) {
  const form = new FormData();
  form.append('path', '/data/' + path);
  form.append('file', new Blob([data]), path.split('/').pop());
  return request('file/putFile', form);
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
}
// Only the two complete, built-in font styles from the editor are permitted.
// Never forward arbitrary CSS, attributes or URLs from the workbench.
async function verifyFonts(css) {
  const hex = await sha256(css);
  if (
    hex !== '83bd72e46fb50bc26d67eaa6acf259471dd676f96cb96ee5680f9563db364fc0' &&
    hex !== 'fbda56acdb4d87e7010446034dfc7539cc639f4be4f9e089b23086e5fdabb2f1'
  )
    throw Error('字体样式不匹配，请检查插件和工作台的版本');
}
async function cleanSvg(text) {
  if (typeof text !== 'string' || text.length > 4 * 1024 * 1024 || /<!DOCTYPE/i.test(text))
    throw Error('无效 SVG');
  const ns = 'http://www.w3.org/2000/svg';
  const root = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
  if (root.localName !== 'svg') throw Error('SVG 解析失败');
  function copy(node, depth) {
    if (
      depth > 64 ||
      node.namespaceURI !== ns ||
      !/^(svg|g|path|circle|ellipse|rect|line|polyline|polygon|text|tspan|title|desc)$/.test(
        node.localName,
      )
    )
      throw Error('不支持的 SVG 元素');
    const el = document.createElementNS(ns, node.localName);
    for (const attr of node.attributes) {
      if (
        !/^(viewBox|width|height|transform|x|y|x1|x2|y1|y2|cx|cy|rx|ry|r|d|points|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|text-anchor|dominant-baseline|font-size|font-family|font-weight|opacity)$/.test(
          attr.name,
        )
      )
        continue;
      if (!/^[\w\s.,()+%#-]*$/.test(attr.value) || /url\s*\(/i.test(attr.value))
        throw Error('不支持的 SVG 属性');
      el.setAttribute(attr.name, attr.value);
    }
    for (const child of node.childNodes) {
      if (child.nodeType === 1) el.append(copy(child, depth + 1));
      if (child.nodeType === 3) el.append(document.createTextNode(child.data));
    }
    return el;
  }
  const style = root.querySelector(':scope > style');
  const css = style?.textContent;
  if (style) {
    await verifyFonts(css);
    style.remove();
  }
  const clean = copy(root, 0);
  if (css) {
    const fonts = document.createElementNS(ns, 'style');
    fonts.textContent = css;
    clean.append(fonts);
  }
  const box = clean.getAttribute('viewBox')?.trim().split(/\s+/).map(Number);
  if (box?.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0)
    throw Error('画布尺寸无效');
  // The renderer uses dark labels. Keep them readable on dark notebook pages.
  const paper = document.createElementNS(ns, 'rect');
  for (const [i, attr] of ['x', 'y', 'width', 'height'].entries())
    paper.setAttribute(attr, String(box[i]));
  paper.setAttribute('fill', '#fff');
  clean.prepend(paper);
  const scale = Math.min(1, 1200 / box[2], 1000 / box[3]);
  clean.setAttribute('width', String(Math.max(1, Math.round(box[2] * scale))));
  clean.setAttribute('height', String(Math.max(1, Math.round(box[3] * scale))));
  return new XMLSerializer().serializeToString(clean);
}
async function png(svg) {
  const image = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(2, 4096 / Math.max(image.width, image.height));
    canvas.width = Math.ceil(image.width * scale);
    canvas.height = Math.ceil(image.height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('PNG 转换失败')))),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function currentSource(id) {
  const attrs = await request('attr/getBlockAttrs', { id });
  return attrs['custom-data-assets'];
}
async function replaceableBlock(state) {
  if (!safeSource(state.source) || (await currentSource(state.id)) !== state.source) return null;
  const { kramdown } = await request('block/getBlockKramdown', { id: state.id });
  const ial = kramdown.match(/\n(\{:[^\n]*\})\s*$/u)?.[1];
  if (!ial || !ial.includes(' custom-data-assets="' + state.source + '"')) return null;
  const content = kramdown.slice(0, kramdown.lastIndexOf(ial)).trim();
  const base = state.source.slice(0, -'.schematic.json'.length);
  const image = ['png', 'svg']
    .map((ext) => base + '.' + ext)
    .find((path) => content === '![原理图](' + path + ')');
  if (!image || !ial.includes(' custom-schematic-image="' + image + '"')) return null;
  return { ial, image };
}
function updateMarkdown(block, oldSource, source, preview) {
  const attrs = block
    ? block.ial
        .replace(' custom-data-assets="' + oldSource + '"', ' custom-data-assets="' + source + '"')
        .replace(
          ' custom-schematic-image="' + block.image + '"',
          ' custom-schematic-image="' + preview + '"',
        )
    : '{: custom-data-assets="' + source + '" custom-schematic-image="' + preview + '"}';
  return '![原理图](' + preview + ')\n' + attrs;
}
async function save(state, data, format) {
  const project = projectData(data.project);
  const svg = await cleanSvg(data.svg);
  const image = format === 'png' ? await png(svg) : svg;
  if (!BLOCK.test(state.id)) throw Error('未找到目标块');
  const update = state.source ? await replaceableBlock(state) : null;
  if (state.source && !update && !window.confirm('图片块已有改动或包含其他内容。另存为副本？'))
    throw Error('保存已取消');
  // Immutable asset pairs keep the previous image readable even after a failed write.
  const base = ASSETS + crypto.randomUUID();
  const source = base + '.schematic.json';
  const preview = base + '.' + format;
  const text = data.verilogInterface;
  if (text !== undefined) {
    if (typeof text !== 'string' || text.length > 8 * 1024 * 1024) throw Error('接口无效或过大');
    project.verilog = { text, sha256: await sha256(JSON.stringify([project.ir, text])) };
  }
  const record = JSON.stringify({ ...project, previous: state.source });
  if (record.length > 8 * 1024 * 1024) throw Error('原理图过大');
  await writeAsset(source, record);
  await writeAsset(preview, image);
  const latest = update ? await replaceableBlock(state) : null;
  if (update && !latest) throw Error('图片块已有改动，请重新打开');
  const dataText = updateMarkdown(latest, state.source, source, preview);
  const params = { dataType: 'markdown', data: dataText };
  if (update) await request('block/updateBlock', { ...params, id: state.id });
  else {
    const ops = await request('block/insertBlock', { ...params, previousID: state.id });
    const id = ops?.[0]?.doOperations?.[0]?.id;
    if (!BLOCK.test(id)) throw Error('插入结果未知，请在笔记中核对');
    state.id = id;
  }
  state.source = source;
  state.viewed = source;
  state.previous = undefined;
}

function mount(tab) {
  const state = tab.data;
  const frame = document.createElement('iframe');
  frame.title = 'Schematic Harness';
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads allow-modals');
  frame.style.cssText = 'width:100%;flex:1;border:0';
  tab.element.style.cssText = 'display:flex;flex-direction:column;height:100%';
  const bar = document.createElement('div');
  bar.className = 'fn__flex fn__flex-center';
  const status = document.createElement('span');
  status.className = 'fn__flex-1';
  status.textContent = '正在连接本地工作台，请确认已启动 Schematic Harness';
  const format = document.createElement('select');
  for (const type of ['svg', 'png']) format.add(new Option(type.toUpperCase(), type));
  const previous = document.createElement('button');
  previous.textContent = '打开上一版本';
  previous.disabled = true;
  const retry = document.createElement('button');
  retry.textContent = '重连';
  const post = (data) => frame.contentWindow.postMessage(data, ORIGIN);
  let ready = false,
    busy = false;
  async function open(path) {
    const source = path ? await readSource(path) : null;
    state.viewed = path;
    state.previous = source?.previous;
    previous.disabled = !state.previous;
    post({
      type: 'schematic:open',
      asset: assetVersion(path),
      project: source?.project ?? null,
      verilogInterface: source?.verilogInterface,
    });
    status.textContent =
      path === state.source ? '保存到笔记时使用' : '正在查看历史，保存将生成新版本';
    if (source?.mismatch) status.textContent = '接口与附件不匹配，已跳过接口';
    ready = true;
  }
  async function handle(event) {
    if (event.origin !== ORIGIN || !frame.contentWindow || event.source !== frame.contentWindow)
      return;
    const data = event.data;
    if (busy || (data?.type === 'schematic:save' && !ready)) {
      // An unanswered request leaves the embedded editor waiting indefinitely.
      if (data?.type === 'schematic:save')
        post({ type: 'schematic:saved', error: '思源正在切换版本或等待连接，请稍后重试' });
      return;
    }
    if (data?.type === 'schematic:ready') {
      ready = false;
      try {
        await open(state.source);
      } catch (error) {
        report(error);
      }
    } else if (data?.type === 'schematic:save' && ready) {
      busy = true;
      try {
        await save(state, data, format.value);
        previous.disabled = false;
        status.textContent = '已保存至笔记';
        post({ type: 'schematic:saved', asset: assetVersion(state.source) });
      } catch (error) {
        report(error);
        post({ type: 'schematic:saved', error: error.message });
      } finally {
        busy = false;
      }
    }
  }
  previous.onclick = async () => {
    if (!ready || busy || !window.confirm('切换版本将放弃未保存的修改，继续？')) return;
    busy = true;
    try {
      const record = await readSource(state.viewed);
      if (record.previous) await open(record.previous);
      else previous.disabled = true;
    } catch (error) {
      report(error);
    } finally {
      busy = false;
    }
  };
  retry.onclick = () => {
    if (busy || (ready && !window.confirm('重连会放弃未保存的修改，继续？'))) return;
    ready = false;
    frame.src = ORIGIN + '/?embed=siyuan';
  };
  bar.append(status, format, previous, retry);
  window.addEventListener('message', handle);
  tab.cleanup = () => window.removeEventListener('message', handle);
  frame.src = ORIGIN + '/?embed=siyuan';
  tab.element.replaceChildren(bar, frame);
}

module.exports = class SchematicPlugin extends Plugin {
  onload() {
    const type = 'schematic';
    this.addTab({
      type,
      init() {
        mount(this);
      },
      destroy() {
        this.cleanup?.();
      },
    });
    const launch = (id, source = null) => {
      if (!BLOCK.test(id)) return report(Error('请先选择笔记正文块'));
      openTab({
        app: this.app,
        custom: { id: this.name + type, title: '原理图', icon: 'iconImage', data: { id, source } },
      }).catch(report);
    };
    this.protyleSlash.push({
      id: 'schematic',
      filter: ['schematic', '原理图'],
      html: '<span class="b3-list-item__text">插入原理图</span>',
      callback: (_protyle, block) => {
        const selection = window.getSelection();
        const id = block?.dataset.nodeId;
        if (!BLOCK.test(id)) return report(Error('请先选择笔记正文块'));
        // Only remove the slash range selected by SiYuan, never arbitrary text.
        if (
          selection?.rangeCount &&
          block.contains(selection.anchorNode) &&
          block.contains(selection.focusNode) &&
          /^[／/](?:schematic|原理图)?$/iu.test(selection.toString())
        )
          document.execCommand('delete');
        launch(id);
      },
    });
    this.onMenu = ({ detail }) => {
      const block = (detail.element ?? detail.blockElements?.[0])?.closest('[data-node-id]');
      const id = block?.dataset.nodeId;
      if (
        !id ||
        !block.querySelector('img') ||
        !safeSource(block.getAttribute('custom-data-assets'))
      )
        return;
      detail.menu.addItem({
        label: '编辑原理图',
        icon: 'iconImage',
        click: async () => {
          try {
            const source = await currentSource(id);
            if (!safeSource(source)) throw Error('找不到原理图源文件');
            launch(id, source);
          } catch (error) {
            report(error);
          }
        },
      });
    };
    for (const event of ['open-menu-image', 'click-blockicon'])
      this.eventBus.on(event, this.onMenu);
  }
  onunload() {
    for (const event of ['open-menu-image', 'click-blockicon'])
      this.eventBus.off(event, this.onMenu);
  }
};

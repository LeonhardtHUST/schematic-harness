import { installFonts } from './fonts/index.js';
import {
  branch,
  index,
  devices,
  prepare,
  add,
  connect,
  cut,
  remove,
  rename,
  pins,
} from './model.js';
import { scene, bounds, snapshot } from './draw.js';

export function mountEditor(element, { project, onChange }) {
  let p = prepare(project),
    box,
    fullBox,
    coords,
    styles,
    routes,
    drag;
  const undo = [],
    redo = [];
  const ui = { selected: new Set(), wire: null, start: null, bends: [] };
  const root = document.createElement('section');
  installFonts(root.ownerDocument);
  root.className = 'schematic-editor';
  root.setAttribute('aria-label', '原理图编辑器');
  root.tabIndex = 0;
  root.style.cssText =
    'height:100%;min-height:460px;display:flex;flex-direction:column;gap:6px;color:#17374d;background:white;font:13px system-ui';
  root.innerHTML =
    '<div style="display:flex;flex-wrap:wrap;gap:4px"></div><div style="display:flex;flex-wrap:wrap;gap:4px"></div><svg style="display:block;flex:1;width:100%;min-height:320px;touch-action:none;background:radial-gradient(#cadae4 1px,transparent 1px) 0 0 / 16px 16px #f7fafc" font-family="JetBrains Maple Mono, monospace" font-size="14" stroke-width="2"></svg><output style="padding:4px"></output>';
  element.replaceChildren(root);
  const [palette, bar, canvas, status] = root.children;
  palette.setAttribute('aria-label', '器件库');
  bar.setAttribute('aria-label', '编辑工具');
  canvas.setAttribute('aria-label', '原理图画布');
  canvas.style.userSelect = 'none';
  const tip = '点引脚连线，拖动位号或数值调整位置。滚轮缩放，拖动空白处平移。图元待核验。';
  function showView(next) {
    box = next;
    canvas.setAttribute('viewBox', box.join(' '));
    status.textContent = ui.start
      ? '点另一引脚完成连线，点导线创建接点，点空白处添加折点。按 Esc 取消。折点数 ' +
        ui.bends.length
      : ui.selected.size
        ? '拖动标注可单独移动文字。选择“自动标注”恢复位置。按 R 旋转，按住 Shift 多选。图元待核验。'
        : tip;
  }
  function draw() {
    const view = scene(p, ui, styles);
    fullBox = bounds(p, view);
    showView(box ?? [...fullBox]);
    coords = view.coords;
    routes = view.routes;
    canvas.innerHTML = view.html;
    for (const el of canvas.querySelectorAll('[data-label]')) el.style.cursor = 'move';
    for (const [b, enabled] of controls) b.disabled = !enabled();
  }
  function clear() {
    ui.selected.clear();
    ui.wire = null;
    ui.start = null;
    ui.bends = [];
  }
  function commit(prev) {
    undo.push(prev);
    if (undo.length > 80) undo.shift();
    redo.length = 0;
    draw();
    onChange(structuredClone(p));
  }
  function edit(fn) {
    const prev = structuredClone(p);
    try {
      fn();
    } catch (error) {
      p = prev;
      draw();
      status.textContent = error.message;
      return;
    }
    commit(prev);
  }
  function history(from, to) {
    if (!from.length) return;
    to.push(p);
    p = from.pop();
    clear();
    draw();
    onChange(structuredClone(p));
  }
  function button(parent, name, run) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.title = name;
    b.onclick = () => {
      root.focus();
      run();
    };
    parent.append(b);
    return b;
  }
  const snap = (x) => Math.round(x / 10) * 10;
  function center() {
    return { x: snap(box[0] + box[2] / 2), y: snap(box[1] + box[3] / 2) };
  }
  function insert(device, pos) {
    if (!device) return;
    clear();
    edit(() => ui.selected.add(add(p, device, pos)));
  }
  devices.forEach((d, i) => {
    const b = button(palette, d[1], () => {
      const pos = center();
      while (p.layout.parts.some((q) => q.x === pos.x && q.y === pos.y)) {
        pos.x += 30;
        pos.y += 30;
      }
      insert(d, pos);
    });
    b.draggable = true;
    b.ondragstart = (e) => e.dataTransfer.setData('application/x-schematic-part', String(i));
  });
  function position(e) {
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      canvas.getScreenCTM().inverse(),
    );
    return { x: snap(x), y: snap(y) };
  }
  canvas.ondragover = (e) => e.preventDefault();
  canvas.ondrop = (e) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('application/x-schematic-part');
    if (/^\d+$/.test(id)) insert(devices[id], position(e));
  };
  function zoom(f, pos = center()) {
    showView([pos.x + (box[0] - pos.x) * f, pos.y + (box[1] - pos.y) * f, box[2] * f, box[3] * f]);
  }
  const selected = () => p.layout.parts.filter((q) => ui.selected.has(q.id));
  function rotate() {
    if (ui.selected.size)
      edit(() => selected().forEach((q) => (q.rotation = (q.rotation + 90) % 360)));
  }
  function duplicate() {
    if (!ui.selected.size) return;
    const parts = selected();
    clear();
    edit(() => {
      for (const q of parts) {
        const c = p.ir.components.find((t) => t.id === q.id);
        const id = add(p, [c.id.match(/^[a-z]+/i)?.[0] ?? 'X', '', c], {
          x: q.x + 60,
          y: q.y + 60,
        });
        p.layout.parts.at(-1).rotation = q.rotation;
        if (q.labels) p.layout.parts.at(-1).labels = structuredClone(q.labels);
        ui.selected.add(id);
      }
    });
  }
  function del() {
    if (ui.wire === null && !ui.selected.size) return;
    edit(() => {
      if (ui.wire !== null) cut(p, ui.wire);
      else remove(p, ui.selected);
      clear();
    });
  }
  function props() {
    if (ui.wire !== null) {
      const w = p.layout.wires[ui.wire];
      const net = index(p).get(w.a).net;
      const name = prompt('网络名称', net);
      if (name && name !== net) edit(() => rename(p, net, name));
      return;
    }
    const c = p.ir.components.find((t) => ui.selected.has(t.id));
    if (!c) return;
    if (c.type === 'switch_control.spst') {
      edit(() => (c.state = c.state === 'open' ? 'closed' : 'open'));
      return;
    }
    if (
      c.device_class === 'logic_gate' ||
      /^logic(?:_basic)?\.(and|or|xor|not|nand|nor)$/.test(c.type) ||
      c.package_units ||
      ['SN74HC00N', 'LM393P', 'ADS8681W'].includes(c.value)
    ) {
      status.textContent =
        (c.value ?? c.type) +
        '  ' +
        pins(c)
          .map((t) => t.name + ' = ' + (t.net ?? '—'))
          .join('   ');
      return;
    }
    const value = prompt(c.id + ' 标注', c.value ?? '');
    if (value === null) return;
    const spice = /^(passive|energy)\./.test(c.type)
      ? prompt('SPICE 值（留空清除）', value === c.value ? (c.spice_value ?? '') : '')
      : null;
    if (/^(passive|energy)\./.test(c.type) && spice === null) return;
    edit(() => {
      c.value = value;
      if (spice) c.spice_value = spice;
      else delete c.spice_value;
    });
  }
  const controls = new Map();
  const hasPart = () => ui.selected.size > 0;
  const hasWire = () => ui.wire !== null;
  const hasSelection = () => hasPart() || hasWire();
  const enabled = {
    撤销: () => undo.length > 0,
    重做: () => redo.length > 0,
    '旋转 R': hasPart,
    复制: hasPart,
    属性: hasSelection,
    自动标注: () => selected().some((q) => q.labels),
    'SPICE 参考地': hasWire,
    '删除 / 断线': hasSelection,
    清除折点: () => !!p.layout.wires[ui.wire]?.bends.length,
  };
  for (const [name, run] of Object.entries({
    撤销: () => history(undo, redo),
    重做: () => history(redo, undo),
    '旋转 R': rotate,
    复制: duplicate,
    属性: props,
    自动标注: () =>
      edit(() =>
        selected().forEach((q) => {
          delete q.labels;
        }),
      ),
    'SPICE 参考地': () => {
      if (ui.wire === null) {
        status.textContent = '请先选择导线';
        return;
      }
      const w = p.layout.wires[ui.wire];
      const net = index(p).get(w.a).net;
      if (!confirm('将 ' + net + ' 设为唯一 SPICE 参考地？')) return;
      edit(() => {
        for (const entry of Object.values(p.ir.nets)) delete entry.spice_ground;
        p.ir.nets[net].spice_ground = true;
      });
    },
    '删除 / 断线': del,
    清除折点: () => {
      if (ui.wire !== null) edit(() => (p.layout.wires[ui.wire].bends = []));
    },
  })) {
    const b = button(bar, name, run);
    if (enabled[name]) controls.set(b, enabled[name]);
    if (name === '自动标注') b.title = '恢复所选器件的位号和数值位置';
  }
  const viewTools = document.createElement('span');
  viewTools.style.cssText = 'display:flex;gap:4px;margin-left:auto';
  bar.append(viewTools);
  button(viewTools, '适应', () => showView([...fullBox]));
  button(viewTools, '＋', () => zoom(0.8)).setAttribute('aria-label', '放大');
  button(viewTools, '−', () => zoom(1.25)).setAttribute('aria-label', '缩小');
  const reference = document.createElement('input');
  reference.setAttribute('aria-label', '器件位号');
  reference.placeholder = '位号如 U1';
  reference.style.width = '7em';
  viewTools.append(reference);
  function locatePart() {
    const id = reference.value.trim();
    const parts = p.layout.parts;
    let i = parts.findIndex((part) => part.id === id);
    if (i < 0) {
      const matches = parts.filter((part) => part.id.toLowerCase() === id.toLowerCase());
      if (matches.length !== 1) {
        status.textContent = matches.length ? '请按位号的原始大小写输入' : '未找到器件 ' + id;
        return;
      }
      i = parts.indexOf(matches[0]);
    }
    // At whole-sheet scale Chromium rounds subpixel text to oversized boxes.
    // Measure at a legible scale before fitting the body and its movable labels.
    const { x, y } = parts[i];
    showView([x - 180, y - 180, 360, 360]);
    const nodes = canvas.querySelectorAll(`[data-part="${i}"],[data-index="${i}"]`);
    const rects = Array.from(nodes, (node) => node.getBoundingClientRect());
    const inverse = canvas.getScreenCTM().inverse();
    const start = new DOMPoint(
      Math.min(...rects.map((r) => r.left)),
      Math.min(...rects.map((r) => r.top)),
    ).matrixTransform(inverse);
    const end = new DOMPoint(
      Math.max(...rects.map((r) => r.right)),
      Math.max(...rects.map((r) => r.bottom)),
    ).matrixTransform(inverse);
    showView([start.x - 24, start.y - 24, end.x - start.x + 48, end.y - start.y + 48]);
    status.textContent = '已定位 ' + parts[i].id;
  }
  button(viewTools, '定位', locatePart);
  reference.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      locatePart();
    }
  };
  function hit(e) {
    const part = e.target.closest('[data-part]'),
      wire = e.target.closest('[data-wire]');
    return {
      key: coords[e.target.dataset.pin],
      id: part ? p.layout.parts[Number(part.dataset.part)].id : null,
      wire: wire ? Number(wire.dataset.wire) : null,
    };
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    root.focus();
    const { key, id, wire } = hit(e),
      pos = position(e);
    const label = e.target.closest('[data-label]');
    if (label && !ui.start) {
      const i = Number(label.dataset.index),
        part = p.layout.parts[i];
      clear();
      ui.selected.add(part.id);
      const inverse = canvas.getScreenCTM().inverse();
      const start = new DOMPoint(e.clientX, e.clientY).matrixTransform(inverse);
      drag = {
        label: label.dataset.label,
        index: i,
        inverse,
        start,
        prev: structuredClone(p),
        x: Number(label.getAttribute('x')) - part.x,
        y: Number(label.getAttribute('y')) - part.y,
      };
      canvas.setPointerCapture(e.pointerId);
      draw();
      return;
    }
    if (e.target.dataset.bend !== undefined) {
      canvas.setPointerCapture(e.pointerId);
      drag = {
        bend: Number(e.target.dataset.bend),
        pos,
        prev: structuredClone(p),
        inverse: canvas.getScreenCTM().inverse(),
      };
      return;
    }
    if (key) {
      if (!ui.start) {
        clear();
        ui.start = key;
        draw();
        return;
      }
      const { start, bends } = ui;
      clear();
      if (start === key) {
        draw();
        return;
      }
      const ts = index(p),
        net = (k) => ts.get(k).net;
      if (
        net(start) &&
        net(key) &&
        net(start) !== net(key) &&
        !confirm('合并网络 ' + net(key) + ' → ' + net(start) + '？')
      ) {
        draw();
        return;
      }
      edit(() => connect(p, start, key, bends, true));
      return;
    }
    if (ui.start) {
      if (wire !== null) {
        const { start, bends } = ui;
        clear();
        edit(() => branch(p, wire, routes[wire], pos, start, bends));
        return;
      }
      ui.bends.push(pos);
      draw();
      return;
    }
    if (wire !== null) {
      clear();
      ui.wire = wire;
      draw();
      if (e.shiftKey) edit(() => p.layout.wires[wire].bends.push(pos));
      else
        status.textContent =
          '按住 Shift 点击导线添加折点。选择“属性”修改网络名，按 Delete 断开导线。';
      return;
    }
    if (!id) clear();
    else {
      ui.wire = null;
      if (!e.shiftKey && !ui.selected.has(id)) ui.selected.clear();
      if (e.shiftKey && ui.selected.has(id)) ui.selected.delete(id);
      else ui.selected.add(id);
    }
    canvas.setPointerCapture(e.pointerId);
    drag = {
      pos,
      id,
      prev: structuredClone(p),
      box: [...box],
      inverse: canvas.getScreenCTM().inverse(),
    };
    draw();
  };
  canvas.onpointermove = (e) => {
    if (!drag) return;
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(drag.inverse);
    if (drag.label) {
      const dx = Math.round(point.x - drag.start.x),
        dy = Math.round(point.y - drag.start.y);
      const part = p.layout.parts[drag.index];
      drag.changed = !!(dx || dy);
      if (drag.changed) {
        part.labels ??= {};
        part.labels[drag.label] = { x: drag.x + dx, y: drag.y + dy };
      } else p.layout.parts[drag.index] = structuredClone(drag.prev.layout.parts[drag.index]);
      draw();
      return;
    }
    const dx = snap(point.x) - drag.pos.x,
      dy = snap(point.y) - drag.pos.y;
    if (drag.bend !== undefined) {
      p.layout.wires[ui.wire].bends[drag.bend] = { x: snap(point.x), y: snap(point.y) };
      drag.changed = true;
    } else if (drag.id) {
      for (const q of selected()) {
        const old = drag.prev.layout.parts.find((v) => v.id === q.id);
        q.x = old.x + dx;
        q.y = old.y + dy;
      }
      drag.changed = !!(dx || dy);
    } else {
      box[0] = drag.box[0] - dx;
      box[1] = drag.box[1] - dy;
    }
    draw();
  };
  canvas.onpointerup = () => {
    const last = drag;
    drag = null;
    if (last?.changed) commit(last.prev);
  };
  canvas.onpointercancel = () => {
    if (drag) p = drag.prev;
    drag = null;
    draw();
  };
  canvas.ondblclick = (e) => {
    if (!hit(e).key) props();
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    if (e.deltaY > 0 ? box[2] < Math.max(50000, fullBox[2]) : box[2] > 150)
      zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, position(e));
  };
  root.onkeydown = (e) => {
    if (drag) {
      if (e.key === 'Escape') canvas.onpointercancel();
      return;
    }
    const key = e.key.toLowerCase(),
      ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && key === 'z') {
      if (e.shiftKey) history(redo, undo);
      else history(undo, redo);
    } else if (ctrl && key === 'y') history(redo, undo);
    else if (ctrl && key === 'd') duplicate();
    else if (!ctrl && key === 'r') rotate();
    else if (key === 'delete' || key === 'backspace') del();
    else if (key === 'escape') {
      clear();
      draw();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  draw();
  return {
    // Diagnostic overlays live only until the next redraw, never in the
    // selection, undo history, exported SVG or saved project.
    locatePin(component, pin, message) {
      const part = p.layout.parts.find((item) => item.id === component);
      const index = coords.indexOf(JSON.stringify([component, 'terminals', pin]));
      if (!part || index < 0) return false;
      clear();
      box = [part.x - 350, part.y - 220, 700, 440];
      draw();
      const pad = canvas.querySelector('[data-pin="' + index + '"]');
      if (!pad) return false;
      const ring = pad.cloneNode(false);
      ring.removeAttribute('data-pin');
      ring.setAttribute('data-highlight', component + '.' + pin);
      ring.setAttribute('r', '10');
      ring.setAttribute('fill', 'none');
      ring.setAttribute('stroke', '#cc3820');
      ring.setAttribute('stroke-width', '3');
      ring.setAttribute('pointer-events', 'none');
      pad.after(ring);
      status.textContent = message;
      root.focus();
      return true;
    },
    clearHighlight() {
      if (canvas.querySelector('[data-highlight]')) draw();
    },
    destroy() {
      root.remove();
    },
    setStyles(next) {
      if (styles === next) return;
      styles = next;
      draw();
    },
    svg() {
      return snapshot(p, scene(p, undefined, styles));
    },
  };
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Fitting a long row of ICs into either host can leave the first reference
// less than one pixel high. Zoom with real wheel events along the left edge.
export async function zoomReference(page, canvas, ref) {
  assert.equal(await ref.textContent(), 'U1');
  const box = await canvas.boundingBox();
  const label = await ref.boundingBox();
  await page.mouse.move(box.x + 2, label.y + label.height / 2);
  for (let i = 0; i < 48 && (await ref.boundingBox()).height < 22; i++)
    await page.mouse.wheel(0, -120);
  const zoomed = await ref.boundingBox();
  assert.ok(zoomed.height >= 22, 'Cannot zoom to the first package');
  return [label.height, zoomed.height].map((n) => Math.round(n * 100) / 100);
}

// At reading zoom, the IC value or a rotated reference may be below the
// viewport. Fit the package and both captions using the editor's zoom control.
export async function showPackage(editor, canvas, index = 0) {
  for (let zoomOuts = 0; ; zoomOuts++) {
    const view = await canvas.evaluate((svg, i) => {
      const box = svg.getBoundingClientRect();
      const bounds = (selector) => svg.querySelector(selector).getBoundingClientRect();
      const body = bounds('[data-part="' + i + '"]');
      const ref = bounds('[data-label="ref"][data-index="' + i + '"]');
      const value = bounds('[data-label="value"][data-index="' + i + '"]');
      const margins = [body, ref, value].flatMap((b) => [
        b.top - box.top,
        box.bottom - b.bottom,
        b.left - box.left,
        box.right - b.right,
      ]);
      return {
        clearancePx: Math.floor(Math.min(...margins)),
        labelHeightPx: Math.floor(Math.min(ref.height, value.height)),
      };
    }, index);
    assert.ok(view.labelHeightPx >= 12, 'Package captions are too small');
    if (view.clearancePx > 0) return { ...view, zoomOuts };
    assert.ok(zoomOuts < 2, 'Package is clipped by the canvas');
    await editor.getByRole('button', { name: '缩小', exact: true }).click();
  }
}

export async function checkLocator(frame, canvas, parts, capture) {
  const tools = frame.locator('.schematic-editor [aria-label="编辑工具"]');
  const field = tools.getByRole('textbox', { name: '器件位号' });
  const button = (name) => tools.getByRole('button', { name, exact: true });
  const submit = button('定位');
  const fit = button('适应');
  // Playwright will scroll a partially clipped button into view on click.
  // Check the whole control before the first interaction can mask that.
  assert.equal(await tools.evaluate((bar) => bar.scrollLeft), 0);
  const bar = await tools.boundingBox();
  for (const control of [field, submit, fit, button('放大'), button('缩小')]) {
    const box = await control.boundingBox();
    assert.ok(
      box.x >= bar.x &&
        box.x + box.width <= bar.x + bar.width &&
        box.y >= bar.y &&
        box.y + box.height <= bar.y + bar.height,
      'Reference controls are clipped by the toolbar',
    );
  }
  const artwork = await canvas.innerHTML();
  await fit.click();
  const overview = await canvas.getAttribute('viewBox');
  async function locate(index, enter) {
    const id = 'U' + (index + 1);
    await field.fill(id);
    if (enter) await field.press('Enter');
    else await submit.click();
    await frame.getByText('已定位 ' + id, { exact: true }).waitFor();
    assert.equal(
      await canvas.locator('[data-label="ref"][data-index="' + index + '"]').textContent(),
      id,
    );
    const view = await showPackage(frame, canvas, index);
    assert.equal(view.zoomOuts, 0, 'Locating a part should show both captions immediately');
    return { id, ...view };
  }
  const last = await locate(parts - 1, true);
  await capture();
  const first = await locate(0, false);
  await fit.click();
  assert.equal(await canvas.getAttribute('viewBox'), overview);
  assert.ok((await canvas.innerHTML()) === artwork, 'Locating a part changed the drawing');
  return { last, first, controlsVisible: true, restored: true };
}

// The clients must submit exactly the same bytes, including module separators.
export function desktopDesign(option = 'W=2') {
  const read = (file) =>
    readFileSync(new URL('../docs/evidence/hdl/' + file + '.sv', import.meta.url), 'utf8');
  if (option === 'toggle128' || option === 'duo64') {
    const single = option === 'toggle128';
    const top = single ? 'toggle' : 'duo';
    return {
      top,
      kind: single ? 'sequential' : 'composition',
      width: single ? 128 : 64,
      parts: 96,
      registers: 128,
      ...(!single && { paths: 3 }),
      source: read('nested/' + top),
    };
  }
  if (option === 'edge34')
    return {
      top: 'edge_capture',
      kind: 'sequential',
      width: 34,
      parts: 100,
      registers: 71,
      source: read('design/edge'),
    };
  if (/^capture(16|24|32|34)$/.test(option)) {
    const width = Number(option.slice(7));
    return {
      top: 'capture',
      kind: 'sequential',
      width,
      parts: { 16: 47, 24: 69, 32: 92, 34: 98 }[width],
      registers: 2 * width + 1,
      source: read('registers/capture'),
    };
  }
  if (option === 'rack16')
    return {
      top: 'rack',
      kind: 'composition',
      width: 16,
      parts: 96,
      registers: 128,
      paths: 14,
      source: ['nested/tower', 'nested/rack'].map(read).join(''),
    };
  if (/^panel(3|12)$/.test(option)) {
    const width = Number(option.slice(5));
    return {
      top: 'panel',
      kind: 'composition',
      width,
      parts: width === 3 ? 44 : 98,
      registers: 1 + 8 * (width + 4),
      paths: 31,
      source: ['nested/tower', 'nested/rack', 'nested/panel'].map(read).join(''),
    };
  }
  if (!/^W=(2|8|16|33)$/.test(option))
    throw Error(
      'Use --native with W=2, W=8, W=16, W=33, capture16, capture24, capture32, capture34, edge34, rack16, panel3, panel12, toggle128 or duo64',
    );
  const width = Number(option.slice(2));
  return {
    top: 'tower',
    kind: 'composition',
    width,
    parts: 3 * width,
    registers: 4 * width,
    paths: 6,
    source: read('nested/tower'),
  };
}

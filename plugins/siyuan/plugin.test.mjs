import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { embedFonts } from '../../packages/editor/fonts/index.js';

function fixture() {
  let handler;
  const messages = [];
  const window = {
    addEventListener: (name, fn) => {
      handler = fn;
    },
    removeEventListener: () => {
      handler = null;
    },
  };
  const sender = { postMessage: (message, origin) => messages.push({ message, origin }) };
  const el = () => ({
    append() {},
    add() {},
    style: {},
    contentWindow: sender,
    setAttribute() {},
    replaceChildren() {},
  });
  const ctx = {
    require: () => ({ Plugin: class {}, showMessage() {} }),
    crypto,
    TextEncoder,
    module: {},
    window,
    document: { createElement: el },
    Option: class {},
  };
  vm.runInNewContext(readFileSync(new URL('plugin.cjs', import.meta.url), 'utf8'), ctx);
  return { ctx, sender, messages, el, handle: (e) => handler(e) };
}
test('project paths are constrained to versioned workspace assets', async () => {
  const { ctx } = fixture();
  for (const source of [
    '../outside',
    'assets/schematic-harness/../../private',
    '/data/assets/a.json',
  ])
    assert.equal(vm.runInNewContext('safeSource(' + JSON.stringify(source) + ')', ctx), false);
  assert.equal(
    vm.runInNewContext(
      "safeSource('assets/schematic-harness/ef917efa-cef3-4df0-b576-c3a030ba7798.schematic.json')",
      ctx,
    ),
    true,
  );
  assert.throws(() => ctx.projectData({ ir: { ir_version: 'legacy' } }));
  await assert.rejects(() => ctx.cleanSvg('<!DOCTYPE svg><svg/>'));
});
test('embed bridge binds to the intended window and origin and rejects invalid saves', async () => {
  const { ctx, sender, messages, el, handle } = fixture();
  const tab = { element: el(), data: { id: '20261221111111-abcde12', source: null } };
  ctx.mount(tab);
  const event = {
    source: sender,
    origin: 'http://127.0.0.1:47831',
    data: { type: 'schematic:ready' },
  };
  await handle({ ...event, origin: 'https://example.com' });
  await handle({ ...event, source: {} });
  assert.equal(messages.length, 0);
  await handle({ ...event, data: { type: 'schematic:save' } });
  assert.match(messages.shift().message.error, /等待连接/);
  await handle(event);
  assert.equal(messages[0].message.type, 'schematic:open');
  assert.equal(messages[0].origin, event.origin);
  await handle({ ...event, data: { type: 'schematic:save' } });
  assert.equal(messages[1].message.type, 'schematic:saved');
  assert.ok(messages[1].message.error);
  tab.cleanup();
});
test('mixed note content and concurrent asset revisions prevent replacement', async () => {
  const { ctx } = fixture();
  const base = 'assets/schematic-harness/ef917efa-cef3-4df0-b576-c3a030ba7798';
  const source = base + '.schematic.json';
  const state = { id: '20261221111111-abcde12', source };
  const block = {
    kramdown:
      '![原理图](' +
      base +
      '.svg)\n{: custom-data-assets="' +
      source +
      '" custom-schematic-image="' +
      base +
      '.svg" custom-test="keep"}',
  };
  const attrs = { 'custom-data-assets': source };
  ctx.FormData = FormData;
  ctx.fetch = async (path) => ({
    ok: true,
    json: async () => ({ code: 0, data: path.includes('/attr/') ? attrs : block }),
  });
  const current = await ctx.replaceableBlock(state);
  assert.ok(current);
  const modified = ctx.updateMarkdown(current, source, 'new-source', 'new-preview');
  assert.match(modified, /custom-test="keep"/);
  assert.match(modified, /custom-data-assets="new-source"/);
  assert.ok(!modified.includes(base));
  attrs['custom-data-assets'] = 'newer.schematic.json';
  assert.equal(await ctx.replaceableBlock(state), null);
  attrs['custom-data-assets'] = source;
  block.kramdown = 'User text\n' + block.kramdown;
  assert.equal(await ctx.replaceableBlock(state), null);
});

test('offline SVG accepts only complete built-in font subsets', async () => {
  const { ctx } = fixture();
  for (const label of ['R1 10 kΩ', '输出 2 μF']) {
    const svg = embedFonts('<svg><text>' + label + '</text></svg>');
    const css = svg.match(/<style>(.*?)<\/style>/)[1];
    assert.equal(css.match(/@font-face/g).length, label.startsWith('R') ? 1 : 2);
    await ctx.verifyFonts(css);
    await assert.rejects(ctx.verifyFonts(css + '@import "external";'), /字体/);
  }
});

test('a save receives an explicit retry response while the previous revision is loading', async () => {
  const { ctx, sender, messages, el, handle } = fixture();
  const source = 'assets/schematic-harness/ef917efa-cef3-4df0-b576-c3a030ba7798.schematic.json';
  const button = el();
  const create = ctx.document.createElement;
  let first = true;
  ctx.document.createElement = (tag) => {
    if (tag === 'button' && first) {
      first = false;
      return button;
    }
    return create();
  };
  ctx.FormData = FormData;
  ctx.window.confirm = () => true;
  const response = {
    ok: true,
    json: async () => ({
      ir: { ir_version: 'schematic-ir/1.0', components: [], nets: {} },
      previous: source.replace('ef91', 'aaaa'),
    }),
  };
  ctx.fetch = async () => response;
  ctx.mount({ element: el(), data: { source } });
  const event = { source: sender, origin: 'http://127.0.0.1:47831' };
  await handle({ ...event, data: { type: 'schematic:ready' } });
  const { resolve, promise } = Promise.withResolvers();
  ctx.fetch = () => promise;
  const switching = button.onclick();
  const save = { ...event, data: { type: 'schematic:save' } };
  await handle({ ...save, source: {} });
  assert.equal(messages.length, 1);
  await handle(save);
  assert.equal(messages[1].message.type, 'schematic:saved');
  assert.match(messages[1].message.error, /稍后重试/);
  resolve(response);
  await switching;
  assert.equal(messages[2].message.type, 'schematic:open');
  await handle(save);
  assert.equal(messages[3].message.type, 'schematic:saved');
  assert.doesNotMatch(messages[3].message.error, /稍后重试/);
});

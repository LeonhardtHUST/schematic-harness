import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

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
    module: {},
    window,
    document: { createElement: el },
    Option: class {},
  };
  vm.runInNewContext(readFileSync(new URL('plugin.cjs', import.meta.url), 'utf8'), ctx);
  return { ctx, sender, messages, el, handle: (e) => handler(e) };
}
test('project paths are constrained to versioned workspace assets', () => {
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
  assert.throws(() => ctx.cleanSvg('<!DOCTYPE svg><svg/>'));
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
  await handle({ ...event, data: { type: 'schematic:save' } });
  assert.equal(messages.length, 0);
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

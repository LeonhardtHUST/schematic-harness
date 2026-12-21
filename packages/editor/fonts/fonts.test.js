import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { embedFonts, installFonts } from './index.js';
import * as web from './web.js';

test('install the shared faces once and load the web Han subset only on demand', async (t) => {
  const styles = [];
  const doc = {
    head: { append: (el) => styles.push(el) },
    getElementById: (id) => styles.find((el) => el.id === id),
    createElement: () => ({}),
  };
  web.installFonts(doc);
  web.installFonts(doc);
  assert.equal(styles.length, 1);
  assert.match(styles[0].textContent, /url\(\/editor\/fonts\/han.woff2\)/);
  styles.length = 0;
  installFonts(doc);
  assert.equal(styles[0].textContent.match(/data:font\/woff2/g).length, 2);
  const fetch = t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, '/editor/fonts/han.woff2');
    return new Response(readFileSync(new URL('han.woff2', import.meta.url)));
  });
  for (const text of ['R2 47 kΩ', 'C1 1 μF', '电压 5 V', '输出']) {
    const svg = '<svg><text>' + text + '</text></svg>';
    assert.equal(await web.prepareFonts(svg), embedFonts(svg));
    assert.equal(await web.prepareFonts(web.embedFonts(svg)), embedFonts(svg));
    assert.equal(fetch.mock.callCount(), /^[RC]/.test(text) ? 0 : 1);
  }
});

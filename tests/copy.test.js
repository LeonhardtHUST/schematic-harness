import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

test('distributed strings use no middle-dot separators', () => {
  for (const root of ['apps', 'packages', 'plugins']) {
    for (const name of readdirSync(root, { recursive: true })) {
      if (!/\.(?:js|mjs|cjs|json|html|css|md)$/.test(name) || name.includes('.test.')) continue;
      const source = readFileSync(join(root, name), 'utf8');
      assert.doesNotMatch(source, /\u00b7|\\u00b7|&middot;|&#(?:183|x0*b7);/i, name);
    }
  }
});

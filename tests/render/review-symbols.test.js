import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { markCases } from '../../scripts/check-mechanical-symbols.mjs';
import { reviewPage } from '../../scripts/review-symbols.mjs';

const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;

test(
  'offline review covers each pose and archived mark at matching scale',
  { skip: !executablePath, timeout: 180000 },
  async (t) => {
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (!r.url().startsWith('data:')) errors.push(r.url().slice(0, 60));
    });
    await page.setContent(reviewPage());
    const totals = await page.evaluate(async () => {
      const el = (id) => document.getElementById(id);
      const sheets = new Set();
      let count = 0;
      const choices = el('rows').querySelectorAll('button');
      for (const row of choices) {
        row.click();
        const angles = el('angles').querySelectorAll('button');
        for (const button of angles) {
          button.click();
          const src = el('source'),
            rendered = el('rendered');
          await src.decode();
          const frame = el('crop').viewBox.baseVal;
          const w = rendered.width.baseVal.value,
            h = rendered.height.baseVal.value;
          if (
            frame.width <= 0 ||
            frame.height <= 0 ||
            frame.x < 0 ||
            frame.y < 0 ||
            frame.x + frame.width > w ||
            frame.y + frame.height > h ||
            !src.naturalWidth ||
            !src.naturalHeight ||
            button.textContent !== el('angle').textContent
          )
            throw Error(row.textContent);
          const pdf = el('pdf').download;
          if (!sheets.has(pdf)) {
            const svg = new Image();
            svg.src = rendered.getAttribute('href');
            await svg.decode();
            if (
              svg.naturalWidth !== w ||
              svg.naturalHeight !== h ||
              !el('pdf').href.startsWith('data:application/pdf;base64,JVBER')
            )
              throw Error(pdf);
            sheets.add(pdf);
          }
          count++;
        }
      }
      return [choices.length, count, sheets.size];
    });
    assert.deepEqual(totals, [59, 224, 5]);
    await page.locator('#rows button').first().click();
    for (const [i, key] of [0, 90, 180, 270, 'marks'].entries()) {
      if (key === 'marks') await page.fill('#query', '跨线');
      else await page.locator('#angles button').nth(i).click();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#pdf').click(),
      ]);
      assert.equal(download.suggestedFilename(), 'circuitikz-' + key + '.pdf');
      const archived = new URL(
        '../../docs/evidence/symbols/mechanical/' + key + '/diagram.pdf',
        import.meta.url,
      );
      assert.deepEqual(readFileSync(await download.path()), readFileSync(archived));
    }
    await page.fill('#query', 'SN74HC74N');
    assert.equal(await page.locator('#rows button').count(), 2);
    await page.locator('#next').click();
    assert.match(await page.locator('#pins').textContent(), /7、14/);
    await page.fill('#query', 'S00555');
    assert.match(await page.locator('#refs').textContent(), /S00555/);
    await page.selectOption('#filter', 'compatibility');
    assert.equal(await page.locator('#detail').isHidden(), true);
    await page.fill('#query', '');
    assert.equal(await page.locator('#rows button').count(), 4);
    assert.deepEqual(errors, []);
  },
);

test(
  'the unfilled crossing group still paints all labels and clears its three or four arms',
  { skip: !executablePath, timeout: 90000 },
  async (t) => {
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    for (const [name, { svg }] of Object.entries(markCases()).slice(0, 4)) {
      await page.setContent(svg);
      const labels = await page.locator('g[aria-label^="x1:"] text').evaluateAll(async (items) => {
        await document.fonts.ready;
        const box = items[0].parentNode.querySelector('line').getBoundingClientRect();
        return items.map((text) => {
          const b = text.getBoundingClientRect(),
            paint = getComputedStyle(text);
          return [
            paint.fill,
            b.width > 0 && b.height > 0 && (b.right < box.left || b.left > box.right),
          ];
        });
      });
      assert.deepEqual(labels, Array(3).fill(['rgb(82, 97, 116)', true]), name);
    }
  },
);

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';

test('long library search results stay within their rows at narrow widths', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-library-titles-'));
  let app, browser;
  try {
    const library = await openLibrary(directory);
    const longTitles = [
      'Geometry Learning from Constraint Engines for Versioned Scholarly Workspaces and Interactive Reasoning in Research',
      'Geometry 几何推理中的可验证约束与论文证据定位以及交互教学实验和可复现研究工作台',
      'Geometry ' + 'WithoutSpaces'.repeat(14),
    ];
    const titles = [...longTitles, ...Array.from({ length: 14 }, (_, index) => 'Geometry Short paper ' + (index + 1))];
    try {
      for (const title of titles) {
        const id = randomUUID(), versionId = randomUUID();
        library.put('papers', { id, title, versionId, versions: [{ id: versionId, pages: 1, name: 'sample.pdf' }], repos: [] });
      }
    } finally { library.close(); }

    app = await createApp({ directory, port: 0 });
    browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' });
    const page = await browser.newPage({ viewport: { width: 1180, height: 510 }, reducedMotion: 'reduce' });
    await page.goto(app.url);
    const search = page.locator('.library-search');
    await search.fill('Geometry');
    const list = page.locator('#library-list nav');
    const results = list.locator('button');
    assert.equal(await results.count(), titles.length);
    const splitter = page.getByRole('separator', { name: /论文库宽度|Library width/ });
    await splitter.press('Home');
    assert.equal(await splitter.getAttribute('aria-valuenow'), '184');

    const layout = () => results.evaluateAll(items => items.map(button => {
      const title = button.querySelector('span');
      const row = button.getBoundingClientRect();
      const label = title.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(title);
      const clipped = getComputedStyle(title).overflowY === 'hidden';
      const visibleLines = [...range.getClientRects()].filter(line => !clipped || line.top < label.bottom);
      return { rowBottom: row.bottom, labelBottom: Math.max(label.bottom, ...visibleLines.map(line => line.bottom)),
        lines: new Set(visibleLines.map(line => line.top)).size, width: row.width, labelRight: label.right, rowRight: row.right };
    }));
    const desktop = await layout();
    assert.ok(await list.evaluate(el => el.scrollHeight > el.clientHeight), 'Search results use a scrollable list');
    for (const [index, row] of desktop.entries()) {
      assert.ok(row.labelBottom <= row.rowBottom + 1, 'Desktop title must fit in its row: ' + JSON.stringify({ index, ...row }));
      assert.ok(row.labelRight <= row.rowRight + 1, 'Desktop title must fit the row width');
      assert.ok(row.lines <= 2, 'Desktop titles use no more than two lines');
    }

    await search.fill('WithoutSpaces');
    assert.equal(await results.count(), 1);
    const longResult = list.getByRole('button', { name: longTitles[2], exact: true });
    assert.equal(await longResult.getAttribute('title'), longTitles[2]);
    await longResult.click();
    assert.equal(await results.first().getAttribute('aria-current'), 'page');
    await page.setViewportSize({ width: 390, height: 780 });
    await page.locator('.library-disclosure').click();
    await search.fill('Geometry');
    assert.equal(await results.count(), titles.length);
    for (const row of await layout()) {
      assert.ok(row.lines <= 1 && row.width <= 220 && row.labelRight <= row.rowRight + 1, 'Mobile title must stay in its horizontal item');
    }
  } finally {
    await browser?.close();
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

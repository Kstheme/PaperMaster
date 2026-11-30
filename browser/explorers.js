import { captureSurface } from './design-evidence.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { openLibrary } from '../server/library.js';
import { assertReadable } from './contrast.js';

const graph = {
  title: 'Retrieval pipeline', nodes: [
    { id: 'rank', stage: 2, title: 'Rerank', operation: 'Sort passages by score' },
    { id: 'encode', stage: 1, title: 'Encode', operation: 'Encode the query' },
    { id: 'return', stage: 3, title: 'Return', operation: 'Return two passages' },
  ], edges: [{ from: 'encode', to: 'rank', label: 'vectors' }, { from: 'rank', to: 'return', label: 'scores' }],
};
const table = {
  title: 'Held-out retrieval', claim: 'Measured on held-out queries.', limitation: 'Compare within a corpus.',
  columns: [{ id: 'recall', label: 'Recall', unit: '%' }, { id: 'latency', label: 'Latency', unit: 'ms' }],
  rows: [
    { method: 'Dense', dataset: 'News', condition: 'Top 5', values: [81, 26] },
    { method: 'Sparse', dataset: 'News', condition: 'Top 10', values: [74, 19] },
    { method: 'Hybrid', dataset: 'News', condition: 'Top 20', values: [92, null] },
    { method: 'Sparse', dataset: 'Books', condition: 'Top 5', values: [68, 15] },
  ],
};

test('Windows reader explores configured stages and reported experiments in both locales and themes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-explorers-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const library = await openLibrary(directory);
  const id = crypto.randomUUID(), versionId = crypto.randomUUID(), jobId = crypto.randomUUID();
  try {
    library.put('papers', { id, title: 'Retrieval study', versionId, versions: [{ id: versionId, name: 'Retrieval.pdf', pages: 1 }], repos: [] });
    library.put('jobs', { id: jobId, references: [{ id, versionId }], mode: 'deep', status: 'completed', formatVersion: 4,
      sections: [{ key: 'overview', title: 'Stages', markdown: graph.title }, { key: 'evidence', title: 'Trials', markdown: table.title }],
      interaction: { sources: [], components: { graph: { status: 'ready', data: graph }, main: { status: 'ready', data: table } } } });
  } finally { library.close(); }

  const server = spawn(process.execPath, ['bin/papermaster.js', '--data-dir', directory, '--port', '0', '--no-open'], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(server, 'exit');
  let browser;
  try {
    const lines = createInterface({ input: server.stdout });
    const [banner] = await Promise.race([once(lines, 'line'), exited.then(() => { throw Error('CLI exited before startup'); })]);
    const url = banner.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' });
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url + '/?paper=' + id + '&job=' + jobId);
    const language = page.getByLabel(/界面语言|Interface language/);
    const theme = page.getByLabel(/阅读主题|Reader theme/);
    for (const locale of ['zh', 'en']) {
      await language.selectOption(locale);
      for (const mode of ['light', 'dark']) {
        await theme.selectOption(mode);
        await page.waitForFunction(mode => getComputedStyle(document.documentElement).colorScheme === mode, mode);
        await page.getByRole('tab', { name: 'Stages' }).click();
        const map = page.getByRole('region', { name: /论文架构图|Paper architecture/ });
        const rank = map.getByRole('button', { name: 'Rerank', exact: true });
        await rank.press('Enter');
        assert.equal(await rank.getAttribute('aria-pressed'), 'true');
        await page.getByText('Sort passages by score', { exact: true }).waitFor();
        await captureSurface(page, 'pipeline', page.locator('.flow-frame'));
        await assertReadable(rank);
        await page.getByRole('button', { name: locale === 'en' ? 'Play the flow' : '播放流程' }).click();
        await page.getByText('Return two passages', { exact: true }).waitFor();
        assert.equal(await map.getByRole('button', { name: 'Return' }).getAttribute('aria-pressed'), 'true');

        await page.getByRole('tab', { name: 'Trials' }).click();
        const dataset = page.getByLabel(locale === 'en' ? 'Dataset or task' : '数据集或任务');
        const metric = page.getByLabel(locale === 'en' ? 'Metric to compare' : '比较指标');
        const sort = page.getByRole('combobox', { name: locale === 'en' ? /^Sort/ : /^排序/ });
        assert.ok(await sort.isDisabled());
        await dataset.selectOption('News');
        await metric.selectOption({ label: 'Latency' });
        const grid = page.getByRole('region', { name: table.title });
        const methods = grid.getByRole('rowheader');
        await sort.selectOption('asc');
        assert.deepEqual(await methods.allTextContents(), ['Sparse', 'Dense', 'Hybrid']);
        await sort.selectOption('desc');
        assert.deepEqual(await methods.allTextContents(), ['Dense', 'Sparse', 'Hybrid']);
        const heading = grid.getByRole('columnheader', { name: 'Latency (ms)' });
        assert.equal(await heading.getAttribute('aria-sort'), 'descending');
        await assertReadable(heading);
        await assertReadable(grid.getByRole('cell', { name: 'Top 5', exact: true }));
        for (const method of ['Sparse', 'Dense']) await grid.getByRole('checkbox', { name: new RegExp(method) }).check();
        const delta = page.getByText(/Latency.*7 ms$/);
        await assertReadable(delta);
        await assertReadable(grid.getByRole('cell', { name: '26', exact: true }));
        await page.getByText('News · Top 10', { exact: true }).waitFor();
        await theme.selectOption(mode === 'dark' ? 'light' : 'dark');
        await delta.waitFor();
        await captureSurface(page, 'experiments', page.locator('.experiment-table'));
        assert.equal(await dataset.inputValue(), 'News');
        assert.equal(await sort.inputValue(), 'desc');
        await dataset.selectOption('Books');
        assert.deepEqual(await methods.allTextContents(), ['Sparse']);
        assert.equal(await delta.count(), 0);
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.kill();
    await exited;
  }
});

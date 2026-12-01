import { generateInteraction } from '../server/interaction.js';
import { displayPreference } from './display-settings.js';
import { captureSurface } from './design-evidence.js';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { openLibrary } from '../server/library.js';
import { createApp } from '../server/http.js';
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
  const connectionId = crypto.randomUUID();
  const repo = { id: crypto.randomUUID(), url: 'https://github.com/example/retrieval', commit: 'd'.repeat(40) };
  try {
    const code = 'dense_input = split(tokens, dtype=int32)';
    const files = [{ name: 'retrieval.py', content: '# Input path\n' + code },
      { name: 'dense.py', content: '# Dense branch\nweights = encode(tokens)\nreturn weights' }];
    const quote = 'The dense encoder sends float32 vectors of shape [B, D] to the fusion module.';
    const nodes = ['Split', 'Dense', 'Sparse', 'Fusion'].map((title, i) => ({
      id: title, title, stage: [0, 1, 1, 2][i], why: title + ' purpose', operation: title + ' operation',
      input: 'input', output: 'output',
    }));
    const evidence = { kind: 'paper', page: 2, quote };
    nodes.find(node => node.id === 'Dense').evidence = [
      { kind: 'code', file: 'retrieval.py', from: 2, to: 2, quote: code, role: 'call' },
      { kind: 'code', file: 'dense.py', from: 2, to: 3, quote: 'return weights', role: 'implementation' },
      { kind: 'code', file: 'dense.py', from: 1, to: 2, quote: 'return weights', role: 'implementation' },
    ];
    const edges = [
      { from: 'Split', to: 'Dense', type: 'int32', shape: '[999]', evidence: {
        kind: 'code', file: 'retrieval.py', from: 2, quote: code } }, { from: 'Split', to: 'Sparse' },
      { from: 'Dense', to: 'Fusion', shape: '[B, D]', type: 'float32', evidence },
      { from: 'Sparse', to: 'Fusion', type: 'int8', shape: '[B, D]', evidence: { ...evidence, page: 1 } },
    ];
    const branch = await generateInteraction({ key: 'graphDetail', repo: files,
      job: { repoId: repo.id, interaction: { components: {} }, generationLanguage: 'en' },
      material: { paper: { id, title: 'Retrieval study', repos: [repo] }, version: { id: versionId }, pages: ['Retrieval', quote] },
      models: { generate: async () => ({ text: JSON.stringify({ intro: 'Follow both inputs', nodes, edges }) }) },
    });
    assert.equal(branch.data.edges[3].shape, undefined);
    library.put('papers', { id, title: 'Retrieval study', versionId, versions: [{ id: versionId, name: 'Retrieval.pdf', pages: 2 }], repos: [repo] });
    assert.equal(branch.data.edges[0].shape, undefined);
    const snapshot = library.path(id, repo.id + '.repo.json');
    await mkdir(dirname(snapshot), { recursive: true });
    await writeFile(snapshot, JSON.stringify(files));
    await writeFile(library.path(id, versionId + '.json'), JSON.stringify(['Retrieval', quote]));
    library.put('connections', { id: connectionId, provider: 'codex', model: 'fixture', label: 'Fixture' });
    library.put('jobs', { id: jobId, repoId: repo.id, connectionId, references: [{ id, versionId }], mode: 'deep', status: 'completed', formatVersion: 4,
      sections: [{ key: 'overview', title: 'Stages', markdown: graph.title }, { key: 'mechanism', title: 'Branches', markdown: 'Fusion' }, { key: 'evidence', title: 'Trials', markdown: table.title }],
      interaction: { sources: [], components: { graphDetail: { status: 'ready', ...branch }, graph: { status: 'ready', data: graph }, main: { status: 'ready', data: table } } } });
  } finally { library.close(); }

  let followup;
  const app = await createApp({ directory, port: 0, codex: {
    models: async () => [{ id: 'fixture', isDefault: true }],
    async generate({ prompt }) {
      followup = JSON.parse(prompt.split('\n\n').at(-1));
      return { text: JSON.stringify({ answer: 'These lines return the encoded weights.' }) };
    },
  } });
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' });
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(app.url + '/?paper=' + id + '&job=' + jobId);


    for (const locale of ['zh', 'en']) {
      await displayPreference(page, 'interface', locale);
      for (const mode of ['light', 'dark']) {
        await displayPreference(page, 'theme', mode);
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
        await displayPreference(page, 'theme', mode === 'dark' ? 'light' : 'dark');
        await delta.waitFor();
        await captureSurface(page, 'experiments', page.locator('.experiment-table'));
        assert.equal(await dataset.inputValue(), 'News');
        assert.equal(await sort.inputValue(), 'desc');
        await dataset.selectOption('Books');
        assert.deepEqual(await methods.allTextContents(), ['Sparse']);
        assert.equal(await delta.count(), 0);
      }
    }
    await page.getByRole('tab', { name: 'Branches' }).click();
    const canvas = page.getByRole('region', { name: 'Paper architecture map' });
    const list = page.getByRole('combobox', { name: 'Module list' });
    const routes = page.locator('.flow-neighbors');
    await routes.getByText('Type · int32').click();
    assert.equal(await routes.getByRole('link').getAttribute('href'), repo.url + '/blob/' + repo.commit + '/retrieval.py#L2');
    await routes.getByRole('button', { name: 'Dense' }).click();
    assert.equal(await list.inputValue(), 'Dense');
    await page.locator('.inline-flow .evidence-trigger').click();
    const source = page.getByRole('dialog').locator('.repository-implementation');
    assert.equal(await source.getByRole('link').getAttribute('href'), repo.url + '/blob/' + repo.commit + '/retrieval.py#L2');
    assert.equal(await source.locator('.source-line[data-current=true]').innerText(), '2  dense_input = split(tokens, dtype=int32)');
    await source.getByRole('button', { name: /dense\.py L2/ }).click();
    assert.equal(await source.getByRole('link').getAttribute('href'), repo.url + '/blob/' + repo.commit + '/dense.py#L2-L3');
    assert.deepEqual(await source.locator('.source-line[data-current=true]').allTextContents(),
      ['2  weights = encode(tokens)\n', '3  return weights']);
    assert.equal(await source.getByRole('button', { name: /dense\.py L1/ }).count(), 0);
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await routes.getByRole('button', { name: 'Fusion' }).press('Enter');
    assert.equal(await list.inputValue(), 'Fusion');
    await routes.getByText('Shape · [B, D] / Type · float32').click();
    assert.ok((await routes.getByRole('link').getAttribute('href')).endsWith('page=2'));
    await routes.getByText('The dense encoder sends', { exact: false }).waitFor();
    assert.equal(await routes.getByText(/int8/).count(), 0);
    await routes.getByRole('button', { name: 'Sparse' }).click();
    await page.getByRole('button', { name: 'Expand focus workspace' }).click();
    const viewport = canvas.locator('.react-flow__viewport');
    const transform = () => viewport.evaluate(el => el.style.transform);
    await page.getByRole('button', { name: 'Fit graph' }).click();
    const fitted = await transform();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    assert.notEqual(await transform(), fitted);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await canvas.press('ArrowRight');
    assert.notEqual(await transform(), fitted);
    await page.getByRole('button', { name: 'Fit graph' }).click();
    assert.equal(await transform(), fitted);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await list.inputValue(), 'Sparse');
    await list.selectOption('Dense');
    await page.getByRole('button', { name: 'Return to inline demo' }).click();
    assert.equal(await canvas.getByRole('button', { name: 'Dense' }).getAttribute('aria-pressed'), 'true');
    await canvas.getByRole('button', { name: 'Split' }).press('Enter');
    assert.equal(await list.inputValue(), 'Split');
    await list.selectOption('Dense');
    await page.getByRole('button', { name: 'Ask about this step' }).click();
    await page.getByText('Core mechanism · Dense · dense.py L2–L3', { exact: true }).waitFor();
    await page.getByRole('textbox', { name: 'Follow-up' }).fill('What do these two lines implement?');
    await page.getByRole('button', { name: 'Send follow-up' }).click();
    await page.getByText('These lines return the encoded weights.', { exact: true }).waitFor();
    assert.deepEqual([followup.position.file, followup.position.from, followup.position.to, followup.commit], ['dense.py', 2, 3, repo.commit]);
    assert.equal(followup.code.find(file => file.name === 'dense.py').lines[3], 'return weights');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await app.close();
  }
});

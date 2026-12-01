import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { pdf } from '../test/fixtures/pdf.js';
import { displayPreference } from './display-settings.js';

test('a new deep reading plays the teaching order and waits for the reader at the return edge', t => playback(t, true));
test('a terminal return edge waits for replay and supports upstream navigation', t => playback(t, false));

async function playback(t, hasOutput) {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-playback-'));
  let browser, app;
  t.after(async () => {
    await browser?.close();
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const orderQuote = 'Split runs before Dense.';
  const condition = 'the residual exceeds the tolerance';
  const returnQuote = 'Fusion returns to Split if ' + condition + '.';
  const evidence = quote => ({ kind: 'paper', page: 1, quote });
  const titles = ['Split', 'Dense', 'Sparse', 'Fusion'];
  if (hasOutput) titles.push('Output');
  const nodes = titles.map((title, i) => ({
    id: title, title, stage: [0, 1, 1, 2, 3][i], why: title + ' purpose',
    input: 'input', output: 'output', operation: title + ' operation',
  }));
  const teachingOrder = ['Split', 'Sparse', 'Dense', 'Fusion'];
  if (hasOutput) teachingOrder.push('Output');
  const graph = { intro: 'Compare both routes.', nodes, teachingOrder,
    edges: [{ from: 'Split', to: 'Dense', executionEvidence: evidence(orderQuote) },
      { from: 'Split', to: 'Sparse', executionEvidence: evidence(orderQuote) },
      { from: 'Dense', to: 'Fusion' }, { from: 'Sparse', to: 'Fusion' }, { from: 'Fusion', to: 'Split' }],
    loop: { from: 'Fusion', to: 'Split', condition, evidence: evidence(returnQuote) } };
  if (hasOutput) graph.edges.push({ from: 'Fusion', to: 'Output' });
  const codex = {
    models: async () => [{ id: 'controlled', label: 'Controlled', isDefault: true, efforts: ['low'], defaultEffort: 'low' }],
    async generate({ model, prompt }) {
      let output = { markdown: 'Follow the refinement procedure.' };
      if (/Section: Paper overview\./.test(prompt)) {
        output = { markdown: orderQuote + '\n\n[[FIGURE:graphoverview1]]',
          demonstrations: [{ kind: 'graph', question: 'How does the refinement loop run?',
            preparation: 'the refinement graph', page: 1, quote: hasOutput ? orderQuote : returnQuote }] };
      } else if (prompt.includes('Component: graphoverview1')) {
        assert.ok(prompt.includes('teachingOrder') && prompt.includes(returnQuote));
        output = graph;
      } else if (/Component: |组件：/.test(prompt)) output = { unavailable: 'No additional material.' };
      return { model, text: JSON.stringify(output) };
    },
  };
  app = await createApp({ directory, port: 0, codex });
  const token = (await (await fetch(app.url + '/api/session')).json()).token;
  const headers = { 'X-PaperMaster-Session': token };
  const connection = await fetch(app.url + '/api/connections', { method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'codex', model: 'controlled' }) });
  assert.equal(connection.status, 201);
  const title = 'Iterative refinement';
  const upload = await fetch(app.url + '/api/papers?name=refinement.pdf', { method: 'POST',
    headers: { ...headers, 'content-type': 'application/pdf' },
    body: pdf(title, [orderQuote, returnQuote, 'Split sends separate inputs to Dense and Sparse. Fusion combines both results.',
      ...(hasOutput ? ['Fusion sends its result to Output.'] : [])].join('\n')) });
  assert.equal(upload.status, 201);
  const paper = await upload.json();
  browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' });
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  await page.goto(app.url);
  await displayPreference(page, 'interface', 'en');
  const button = name => page.getByRole('button', { name });
  await button(title).click();
  await page.getByRole('tab', { name: 'Read', exact: true }).click();
  await button(/^Deep read/).click();
  await page.getByLabel('Deep read interaction level').selectOption('full');
  await button('Start Detailed interactive deep read').click();
  await page.getByText('Teaching order · ' + teachingOrder.join(' → '), { exact: true }).waitFor();
  const execution = page.getByText('Execution order · Split → Dense', { exact: true });
  await execution.click();
  assert.equal(await execution.locator('xpath=ancestor::details[1]').getByRole('link', { name: title }).getAttribute('href'),
    '/?paper=' + paper.id + '&pdf=' + paper.versionId + '&page=1');
  assert.equal(await page.getByText('Execution order · Split → Sparse').count(), 0);
  const list = page.getByRole('combobox', { name: 'Module list' });
  const route = name => page.locator('.flow-neighbors').getByRole('button', { name, exact: true });
  const active = id => page.waitForFunction(id => document.querySelector('.branch-list select')?.value === id, id);
  await button('Play the flow').click();
  await active('Sparse');
  if (hasOutput) await page.locator('.react-flow').getByRole('button', { name: 'Split', exact: true }).click();
  else await route('Split').click();
  await active('Split');
  await button('Play the flow').waitFor();
  await route('Dense').click();
  assert.equal(await list.inputValue(), 'Dense');
  await list.selectOption('Split');
  await button('Play the flow').click();
  for (const id of ['Sparse', 'Dense', 'Fusion']) await active(id);
  await button(hasOutput ? 'Play the flow' : 'Replay teaching sequence').waitFor();
  await page.getByText('Iteration 1 · Return condition · ' + condition).waitFor();
  await route('Start next iteration · Split').press('Enter');
  await active('Split');
  await page.getByText('Iteration 2 · Return condition · ' + condition).waitFor();
  await active('Sparse');
}

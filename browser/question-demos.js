import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { pdf } from '../test/fixtures/pdf.js';
import { displayPreference } from './display-settings.js';

const quote = 'The output equals twice the input.';
const offset = 'The offset equals the input plus one.';
const anchor = 'Continue reading here after the calculation.';
const question = 'How does doubling the input affect the output?';
const second = 'What changes when a constant offset is added?';
const preparation = 'the input and doubled output';
const intro = 'The sensor reading feeds separate gain and offset calculations.';
const missingCode = 'The fixed paper gives the gain but does not identify its implementation.';
const marker = n => '[[FIGURE:formulaoverview' + n + ']]';
const chapter = {
  markdown: [intro, marker(1), anchor, ...Array.from({ length: 24 }, (_, i) => 'Calibration paragraph ' + (i + 1) + '.'),
    offset, marker(2), 'The implementation is unspecified.', marker(3), intro, '[[FIGURE:graphoverview4]]',
    'Compare the sensors.', '[[FIGURE:tableoverview5]]', marker(6), marker(7)].join('\n\n'),
  demonstrations: [
    { question, preparation, page: 1, quote },
    { question: second, preparation: 'the shifted output', page: 1, quote: offset },
    { question: 'Where is the implementation?', preparation: 'the implementation mapping', page: 2, quote: 'Absent line' },
    { kind: 'graph', question: 'Which calculations use the sensor reading?', preparation: 'the calibration branches', page: 1, quote: intro },
    { kind: 'table', question: 'Which sensor has higher gain?', preparation: 'the gain comparison', page: 1,
      quote: 'Reported sensor gains', tableNumber: 1 },
    { question: 'What is the inverse gain?', preparation: 'the inverse calibration', page: 1, quote: 'An absent passage' },
    { question: 'How is the sensor noise distributed?', preparation: 'the noise variance', page: 1, quote },
  ],
};
const demo = {
  title: 'Sensor gain', latex: 'y=2x', objective: 'Change the input and compare outputs.', prediction: 'Predict the gain.',
  explanation: 'Each unit adds two to the output.', inputs: [{ id: 'x', label: 'Input', min: 0, max: 5, step: 1, value: 2 }],
  steps: [{ id: 'raw', label: 'Reading', expr: 'x' }, { id: 'y', label: 'Output', expr: ['mul', 2, 'raw'] }],
  outputs: ['y'], bars: ['y'],
};

test('import, stream a chapter, and operate a late source-backed demo in the deep reader', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-question-demos-'));
  const finishChapter = Promise.withResolvers();
  const finishDemo = Promise.withResolvers();
  const calls = [];
  const prompts = [];
  let invalid = true;
  const remoteFetch = async (url, { body }) => {
    const request = JSON.parse(body).input;
    const prompt = typeof request === 'string' ? request : request[0].content[0].text;
    const name = /Component: (\w+)/.exec(prompt)?.[1];
    prompts.push(name || prompt);
    if (name) calls.push(name);
    let output;
    if (name === 'formulaoverview1') {
      assert.ok(prompt.includes(question) && prompt.includes(quote));
      assert.ok(JSON.parse(prompt.split('\n\n').at(-1)).chapter.includes(marker(1)));
      await finishDemo.promise;
      output = { ...demo, missingMaterial: missingCode };
    } else if (name === 'formulaoverview7') {
      output = { unavailable: 'No noise distribution is specified.' };
    } else if (name === 'formulaoverview2') {
      output = { ...demo, title: 'Sensor offset', latex: 'y=x+1',
        steps: [{ id: 'y', expr: invalid ? ['div', 'x', 0] : ['add', 'x', 1] }] };
    } else if (name === 'graphoverview4') {
      const nodes = ['Sensor', 'Gain', 'Offset'].map((title, index) => ({ id: title, title, stage: index ? 1 : 0, why: title, input: 'Input',
        operation: title, output: 'Transformed value' }));
      output = { title: 'Calibration sequence', intro, nodes, edges: [{ from: 'Sensor', to: 'Gain' }, { from: 'Sensor', to: 'Offset' }] };
    } else if (name === 'tableoverview5') {
      const { layout } = JSON.parse(prompt.split('\n\n').at(-1));
      output = { title: 'Reported sensor gains', claim: 'Sensor B has higher gain.', limitation: 'Reported conditions only.',
        columns: [{ id: 'gain', label: 'Gain' }], rows: ['Alpha 12', 'Beta 24'].map((label, i) => ({
          method: label.split(' ')[0], dataset: 'Calibration', values: [12 * (i + 1)],
          line: Number(layout.split('\n').find(line => line.includes(label))?.split(':')[0]),
        })) };
    } else if (prompt.includes('Plan the hands-on parts')) {
      assert.ok(prompt.includes('[p1b1]') && prompt.includes(quote));
      output = { relationships: [{ chapter: 'overview', kind: 'formula', sourceId: 'p1b1',
        afterHeading: 'Calibration', question, preparation }] };
    } else if (prompt.includes('Section: Paper overview.')) {
      assert.ok(prompt.includes(quote) && prompt.includes('[PDF page 1]'));
      assert.ok(prompt.includes('Assigned relationships: [{"chapter":"overview"') && prompt.includes(question));
      output = chapter;
    } else output = { markdown: 'The remaining discussion needs only prose.' };
    const encoded = JSON.stringify(output);
    const stream = new ReadableStream({ async start(controller) {
      const send = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
      const split = output === chapter ? encoded.indexOf(marker(1)) : 0;
      if (split) {
        send({ type: 'response.output_text.delta', delta: encoded.slice(0, split) });
        await finishChapter.promise;
      }
      send({ type: 'response.output_text.delta', delta: encoded.slice(split) });
      send({ type: 'response.completed', response: { model: 'controlled' } });
      controller.close();
    } });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
  };
  const app = await createApp({ directory, port: 0, remoteFetch, vault: { async set() {}, async get() { return 'fixture'; } } });
  t.after(async () => {
    finishChapter.resolve(); finishDemo.resolve();
    await app.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const { token } = await (await fetch(app.url + '/api/session')).json();
  const headers = { 'x-papermaster-session': token, 'content-type': 'application/json' };
  const connection = await fetch(app.url + '/api/connections', { method: 'POST', headers,
    body: JSON.stringify({ provider: 'openai', model: 'controlled', key: 'fixture' }) });
  assert.equal(connection.status, 201);
  const browser = await chromium.launch({ channel: 'msedge' });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1360, height: 800 } });
  page.setDefaultTimeout(10000);
  await page.goto(app.url);
  await displayPreference(page, 'interface', 'en');
  await page.locator('#local-pdf').setInputFiles({ name: 'sensor.pdf', mimeType: 'application/pdf',
    buffer: pdf('Sensor Calibration', [intro, quote, offset, 'Table 1: Reported sensor gains', 'Alpha 12', 'Beta 24'].join('\n')) });
  await page.getByRole('button', { name: /^Deep read/ }).click();
  await page.getByLabel('Deep read interaction level').selectOption('full');
  const started = page.waitForResponse(res => res.url().endsWith('/api/jobs') && res.status() === 202);
  await page.getByRole('button', { name: 'Start Detailed interactive deep read', exact: true }).click();
  const { id, references } = await (await started).json();
  await page.getByRole('heading', { name: 'Detailed interactive deep read', exact: true }).waitFor();
  await page.getByText(intro, { exact: true }).first().waitFor();
  assert.equal(await page.locator('[data-reading-figure], .formula-lab').count(), 0);
  finishChapter.resolve();
  await page.getByText('Preparing ' + preparation, { exact: true }).waitFor();
  const primary = page.locator('[data-reading-figure="formulaoverview1"]');
  const secondary = page.locator('[data-reading-figure="formulaoverview2"]');
  assert.equal(await primary.evaluate(el => el.open), true);
  assert.equal(await secondary.evaluate(el => el.open), false);
  assert.equal(await primary.locator('input').count(), 0);
  const paragraph = page.getByText('Calibration paragraph 5.', { exact: true });
  await paragraph.evaluate(el => el.scrollIntoView({ block: 'start' }));
  const top = await paragraph.evaluate(el => el.getBoundingClientRect().top);
  assert.ok(await primary.evaluate(el => el.getBoundingClientRect().bottom < 0));
  finishDemo.resolve();
  const input = primary.getByRole('slider', { name: 'Adjust Input' });
  await input.waitFor();
  assert.ok(Math.abs(await paragraph.evaluate(el => el.getBoundingClientRect().top) - top) <= 2, 'keep the current paragraph in place');
  assert.equal(await primary.locator('.lab-results output').innerText(), '4');
  await input.press('ArrowRight');
  assert.equal(await primary.locator('.lab-results output').innerText(), '6');
  const outputStep = primary.locator('.lab-substitutions').getByRole('button', { name: 'Output' });
  await outputStep.press('Enter');
  assert.equal(await outputStep.getAttribute('aria-pressed'), 'true');
  await primary.getByRole('button', { name: 'Original evidence' }).click();
  const evidence = page.getByRole('dialog');
  await evidence.getByText(quote, { exact: true }).waitFor();
  assert.equal(await evidence.getByRole('link').getAttribute('href'),
    '/?paper=' + references[0].id + '&pdf=' + references[0].versionId + '&page=1');
  await evidence.getByRole('button', { name: 'Close' }).click();
  await secondary.locator('summary').click();
  assert.equal(await secondary.locator('input').count(), 0);
  await secondary.getByText('This card couldn’t be generated.').waitFor();
  await secondary.getByRole('button', { name: 'Original evidence' }).click();
  await evidence.getByText(offset, { exact: true }).waitFor();
  await evidence.getByRole('button', { name: 'Close' }).click();
  await primary.getByText(missingCode).waitFor();
  await secondary.locator('button:enabled').filter({ hasText: /Retry/i }).waitFor();
  const before = await (await fetch(app.url + '/api/jobs/' + id, { headers })).json();
  const beforeRetry = prompts.length;
  invalid = false;
  await secondary.getByRole('button', { name: /Retry/i }).click();
  await secondary.getByRole('slider').waitFor();
  assert.equal(await secondary.locator('.lab-results output').innerText(), '3');
  assert.equal(await input.inputValue(), '3');
  const missing = page.locator('[data-reading-figure="formulaoverview3"]');
  await missing.locator('summary').click();
  await missing.getByText('No source page was located in this version.').waitFor();
  const saved = await (await fetch(app.url + '/api/jobs/' + id, { headers })).json();
  assert.equal(saved.status, 'completed');
  assert.equal(saved.sections.length, 6);
  assert.deepEqual(calls, ['formulaoverview1', 'formulaoverview2', 'formulaoverview2', 'graphoverview4', 'tableoverview5', 'formulaoverview7', 'formulaoverview2']);
  assert.deepEqual(prompts.slice(beforeRetry), ['formulaoverview2']);
  assert.deepEqual(saved.sections, before.sections);
  assert.deepEqual(saved.interaction.components.formulaoverview1, before.interaction.components.formulaoverview1);
  for (const [key, message] of [['formulaoverview6', 'The cited page contains no matching passage for this question.'],
    ['formulaoverview7', 'No noise distribution is specified.']]) {
    const slot = page.locator('[data-reading-figure="' + key + '"]');
    await slot.locator('summary').click();
    await slot.getByText(message).waitFor();
    assert.equal(await slot.getByRole('button', { name: /Retry/i }).count(), 0);
    assert.equal((await fetch(app.url + '/api/jobs/' + id + '/component/' + key, { method: 'POST', headers })).status, 409);
  }
  for (const [key, title] of [['graphoverview4', 'Calibration sequence'], ['tableoverview5', 'Reported sensor gains']]) {
    assert.equal(saved.interaction.components[key].status, 'ready', JSON.stringify(saved.interaction.components[key]));
    const slot = page.locator('[data-reading-figure="' + key + '"]');
    assert.equal(await slot.evaluate(el => el.open), false);
    await slot.locator('summary').first().click();
    await slot.getByText(title, { exact: true }).first().waitFor();
  }
  const graph = page.locator('[data-reading-figure="graphoverview4"]');
  const branch = graph.locator('.react-flow').getByRole('button', { name: 'Offset', exact: true });
  await branch.click();
  await graph.getByRole('button', { name: 'Original evidence' }).click();
  await evidence.getByText(intro, { exact: true }).waitFor();
  await evidence.getByRole('button', { name: 'Close' }).click();
  const summary = graph.locator('summary').first();
  await summary.click();
  await summary.click();
  assert.equal(await branch.getAttribute('aria-pressed'), 'true');
  assert.equal(await graph.getByRole('combobox').inputValue(), 'Offset');
  assert.equal(await graph.locator('.module-description summary').innerText(), 'Offset');
  assert.equal(await outputStep.getAttribute('aria-pressed'), 'true');
  assert.equal(await input.inputValue(), '3');
  await page.getByRole('tab', { name: 'Method and key formulas' }).click();
  await page.getByText('The remaining discussion needs only prose.', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-reading-figure]').count(), 0);
  const exported = await (await fetch(app.url + '/api/jobs/' + id + '/note', { headers })).json();
  for (const entry of [question, quote, second, offset, missingCode, 'Calibration sequence', 'Reported sensor gains']) {
    assert.ok(exported.markdown.includes(entry), entry);
  }
  await page.reload();
  await page.getByRole('button', { name: 'Sensor Calibration', exact: true }).click();
  await page.getByRole('tab', { name: 'Reading history' }).click();
  await page.getByRole('button', { name: /Detailed interactive deep read/ }).click();
  await page.getByRole('tab', { name: 'Paper overview' }).click();
  await input.waitFor();
  assert.equal(await primary.locator('.lab-results output').innerText(), '4');
  assert.equal(await secondary.evaluate(el => el.open), false);
  assert.deepEqual(prompts.slice(beforeRetry), ['formulaoverview2']);
  t.diagnostic(process.platform + ' | Edge ' + browser.version());
});

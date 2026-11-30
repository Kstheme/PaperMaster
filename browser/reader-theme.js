import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';

// Measure the text against the nearest opaque reading surface in the rendered page.
async function assertReadable(locator) {
  const ratio = await locator.evaluate(element => {
    const luminance = rgb => {
      const [r, g, b] = rgb.match(/\d+/g).map(Number).map(channel => {
        const value = channel / 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    };
    let surface = element;
    while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') surface = surface.parentElement;
    const ink = luminance(getComputedStyle(element).color);
    const paper = luminance(getComputedStyle(surface).backgroundColor);
    return (Math.max(ink, paper) + .05) / (Math.min(ink, paper) + .05);
  });
  assert.ok(ratio >= 4.5, 'Reading contrast was ' + ratio.toFixed(2));
}

test('Windows reader switches themes in place during exploration and streamed feedback', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-theme-'));
  const launch = colorScheme => chromium.launchPersistentContext(join(directory, 'browser-profile'), {
    channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge', colorScheme, reducedMotion: 'reduce',
  });
  let app;
  let context;
  try {
    context = await launch('dark');
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const quote = 'The largest score ranks first.';
    await page.setContent('<svg width="120" height="48"><rect width="120" height="48" fill="#f32d75"/></svg><p>Figure 1: Score legend</p><p>' + quote + '</p>');
    const pdf = await page.pdf({ printBackground: true });
    const id = randomUUID(), versionId = randomUUID(), connectionId = randomUUID();
    const question = { id: randomUUID(), prompt: { zh: '哪个分数排第一？', en: 'Which score ranks first?' },
      answerLanguage: 'any', rubric: 'Explain ordering.' };
    const evidence = [{ kind: 'paper', page: 1, quote }];
    const module = { id: randomUUID(), title: 'Ordering', objective: 'Rank the candidates', topics: ['idea'],
      passCriteria: question.rubric, questions: [question], evidence };
    const source = { id: 'figure-1-1', page: 1, type: 'figure', number: 1, caption: 'Score legend' };
    const section = { key: 'ranking', title: '分数 · Scores', markdown: 'Compare 分数 $s_i$ with `score[i]`.', simulation: 'softmax' };
    const reading = { id: randomUUID(), references: [{ id, versionId }], connectionId, status: 'completed', mode: 'deep',
      sections: [section], formatVersion: 4, interaction: { sources: [source], components: {} } };
    const repository = { key: 'angle', title: 'Angle study', searched: [], evidence: [], markdown: 'Inspect the angle.',
      walkthrough: { title: 'Angle demonstration', demo: 'angle', nodes: [
        { id: 'measure-angle', title: 'Measure' }, { id: 'read', title: 'Read the angle', formula: '360 - a' },
      ] } };
    const repoJob = { ...reading, id: randomUUID(), mode: 'repo', interaction: undefined,
      sections: [{ ...section, simulation: undefined, repository }] };
    const skim = { ...reading, id: randomUUID(), mode: 'skim', interaction: undefined };
    const guided = { ...reading, id: randomUUID(), mode: 'guided', interaction: undefined, generationLanguage: 'en', guidedVersion: 1,
      guidedPlan: { paper: { paperId: id, versionId, title: 'Scores', version: 'v1' }, modules: [module], missing: [] },
      guidedPosition: { moduleId: module.id, questionId: question.id }, guidedExercise: { questions: {}, attempts: [], repairStack: [] } };
    const library = await openLibrary(directory);
    try {
      library.put('papers', { id, title: 'Scores', versionId, versions: [{ id: versionId, name: 'Scores.pdf', pages: 1 }], repos: [] });
      library.put('connections', { id: connectionId, provider: 'openai', credential: 'vault', label: 'Test model', model: 'fixture' });
      for (const job of [skim, reading, repoJob]) library.put('jobs', job);
      library.put('jobs', guided);
      await mkdir(library.path(id, ''));
      await writeFile(library.path(id, versionId + '.pdf'), pdf);
      await writeFile(library.path(id, versionId + '.json'), JSON.stringify([quote]));
    } finally { library.close(); }

    let finishFeedback;
    let calls = 0;
    app = await createApp({ directory, vault: { get: async () => 'fixture' }, remoteFetch: async () => {
      calls++;
      const beginning = '{"markdown":"Checking the order.';
      const result = JSON.stringify({ markdown: 'Checking the order.\n\nThe ranking is correct.', assessments: [{
        targetId: question.id, understanding: { status: 'passed', met: ['Ordering'], missing: [], excerpts: [quote] },
        evidence, english: null,
      }], repair: null, example: null });
      return new Response(new ReadableStream({ start(controller) {
        const send = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
        send({ type: 'response.output_text.delta', delta: beginning + '\\n\\n' });
        finishFeedback = () => {
          send({ type: 'response.output_text.delta', delta: result.slice(beginning.length + 4) });
          send({ type: 'response.completed' });
          controller.close();
        };
      } }), { headers: { 'content-type': 'text/event-stream' } });
    } });
    const link = job => app.url + '/?paper=' + id + '&job=' + job.id;
    const scheme = (page, value) => page.waitForFunction(value =>
      getComputedStyle(document.documentElement).colorScheme === value, value);
    const theme = page.getByRole('combobox', { name: /阅读主题|Reader theme/ });
    // Check the first-load palette while the React bundle is still on the wire.
    const bundle = /\/assets\/[^/]+\.js$/;
    const gate = Promise.withResolvers();
    await page.route(bundle, async route => { await gate.promise; await route.continue(); });
    try {
      await page.goto(link(reading), { waitUntil: 'commit' });
      await scheme(page, 'dark');
    } finally {
      gate.resolve();
      await page.unrouteAll({ behavior: 'wait' });
    }
    async function checkReading() {
      const article = page.locator('article');
      for (const item of [theme, article.getByRole('heading', { name: section.title }), article.locator('.katex-html'),
        article.getByText('score[i]', { exact: true }), article.getByText(/Compare 分数/)]) await assertReadable(item);
    }
    await scheme(page, 'dark');
    await checkReading();
    assert.equal(await theme.inputValue(), 'system');
    await theme.selectOption('light');
    await scheme(page, 'light');
    await checkReading();
    await theme.selectOption('system');
    await scheme(page, 'dark');
    await page.getByLabel('界面语言').selectOption('en');
    await page.getByRole('option', { name: 'Follow system', exact: true }).waitFor({ state: 'attached' });
    await page.emulateMedia({ colorScheme: 'light' });
    await scheme(page, 'light');
    await checkReading();
    const slider = page.getByRole('slider', { name: 'Candidate A score' });
    await slider.press('End');
    const value = await slider.getAttribute('aria-valuenow');
    assert.equal(value, '4');
    const chart = page.getByRole('img', { name: /weight/i });
    const chartPixels = () => chart.locator('canvas').evaluate(canvas => canvas.toDataURL());
    const dayChart = await chartPixels();
    await page.getByText('Figures and tables in the paper', { exact: true }).click();
    await page.getByText(/Original figure 1/i).click();
    const figure = page.getByRole('img', { name: 'Score legend' });
    await figure.evaluate(img => img.decode());
    async function paperPixels() {
      await figure.scrollIntoViewIfNeeded();
      const { x, y, width, height } = await figure.boundingBox();
      // Exclude the themed frame and any fractional edge pixels.
      return page.screenshot({ clip: { x: Math.ceil(x) + 2, y: Math.ceil(y) + 2,
        width: Math.floor(width) - 4, height: Math.floor(height) - 4 } });
    }
    const dayFigure = await paperPixels();
    await theme.selectOption('dark');
    await scheme(page, 'dark');
    await checkReading();
    assert.equal(await slider.getAttribute('aria-valuenow'), value);
    assert.notEqual(await chartPixels(), dayChart);
    assert.ok(dayFigure.equals(await paperPixels()), 'The displayed original figure changed color');
    await page.getByRole('heading', { name: section.title }).waitFor();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.emulateMedia({ colorScheme: 'light' });
    await scheme(page, 'dark');
    await page.goto(link(repoJob));
    const ray = page.getByRole('slider', { name: 'Rotate ray BC' });
    await ray.press('ArrowLeft');
    const angle = await ray.inputValue();
    await page.getByRole('button', { name: /Read the angle/ }).click();
    const drawing = page.locator('canvas[role=img]');
    const nightDrawing = await drawing.evaluate(canvas => canvas.toDataURL());
    await theme.selectOption('light');
    await scheme(page, 'light');
    assert.equal(await ray.inputValue(), angle);
    assert.equal(await page.getByRole('button', { name: /Read the angle/ }).getAttribute('aria-pressed'), 'true');
    assert.notEqual(await drawing.evaluate(canvas => canvas.toDataURL()), nightDrawing);
    await page.goto(link(skim));
    await page.getByRole('heading', { name: section.title }).waitFor();
    await theme.selectOption('dark');
    await scheme(page, 'dark');
    await context.close();
    context = await launch('light');
    const reopened = await context.newPage();
    reopened.setDefaultTimeout(10000);
    reopened.on('pageerror', error => errors.push(error.message));
    await reopened.goto(link(guided));
    const selector = reopened.getByRole('combobox', { name: 'Reader theme' });
    assert.equal(await selector.inputValue(), 'dark');
    await scheme(reopened, 'dark');
    const answer = reopened.getByRole('textbox', { name: 'Your answer' });
    await answer.fill(quote);
    await selector.selectOption('system');
    await scheme(reopened, 'light');
    assert.equal(await answer.inputValue(), quote);
    await reopened.emulateMedia({ colorScheme: 'dark' });
    await scheme(reopened, 'dark');
    await reopened.getByRole('button', { name: 'Submit answer' }).click();
    await reopened.getByText('Checking the order.', { exact: true }).waitFor();
    await selector.selectOption('light');
    await scheme(reopened, 'light');
    await reopened.getByText(question.prompt.en, { exact: true }).waitFor();
    finishFeedback();
    await reopened.getByText('The ranking is correct.', { exact: true }).waitFor();
    assert.equal(calls, 1);

    await reopened.goto(app.url + '/?paper=' + id + '&pdf=' + versionId + '&page=1');
    const original = reopened.getByRole('link', { name: /PDF/i }).filter({ visible: true });
    const href = await original.getAttribute('href');
    await selector.selectOption('dark');
    assert.equal(await original.getAttribute('href'), href);
    for (const preference of ['dark', 'light']) {
      await selector.selectOption(preference);
      const pending = reopened.waitForEvent('download');
      await reopened.getByRole('button', { name: 'Download original' }).click();
      const downloaded = await pending;
      assert.deepEqual(await readFile(await downloaded.path()), pdf);
    }
    for (const name of ['Main note', 'Related papers']) {
      const tab = reopened.getByRole('tab', { name });
      await tab.click();
      for (const preference of ['dark', 'light']) {
        await selector.selectOption(preference);
        assert.equal(await tab.getAttribute('aria-selected'), 'true');
        await assertReadable(tab);
      }
    }
    for (const name of ['Method tables', 'Model connection', 'Import a paper']) {
      await reopened.getByRole('button', { name, exact: true }).click();
      for (const preference of ['dark', 'light']) {
        await selector.selectOption(preference);
        await assertReadable(reopened.getByRole('main').getByRole('heading').first());
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await context?.close();
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

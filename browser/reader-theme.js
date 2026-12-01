import { displayPreference } from './display-settings.js';
import { captureSurface } from './design-evidence.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';
import { solveDemo } from '../server/interaction-math.js';

import { geometryFixture } from '../test/fixtures/geometry.mjs';
import { assertReadable } from './contrast.js';

test('Windows reader preserves theme, submitted demos, retries and supplements through restart', async () => {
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
    const quote = 'The two angles add to a full turn.';
    const formulaQuote = 'The scaled logit equals the logit divided by temperature.';
    const paperText = quote + ' ' + formulaQuote;
    await page.setContent('<svg width="120" height="48"><rect width="120" height="48" fill="#f32d75"/></svg><p>Figure 1: Score legend</p><p>' + paperText + '</p>');
    const pdf = await page.pdf({ printBackground: true });
    const id = randomUUID(), versionId = randomUUID(), connectionId = randomUUID();
    const question = { id: randomUUID(), prompt: { zh: '为什么回填 101°？', en: 'Why return 101°?' },
      answerLanguage: 'any', rubric: 'Relate the two angles to a full turn.' };
    const evidence = [{ kind: 'paper', page: 1, quote }];
    const module = { id: randomUUID(), title: 'Angles', objective: 'Explain the angle conversion', topics: ['idea'],
      passCriteria: question.rubric, questions: [question], evidence };
    const source = { id: 'figure-1-1', page: 1, type: 'figure', number: 1, caption: 'Score legend' };
    const section = { key: 'ranking', title: '分数 · Scores', markdown: 'Compare 分数 $s_i$ with `score[i]`.', simulation: 'softmax' };
    const reading = { id: randomUUID(), references: [{ id, versionId }], connectionId, status: 'completed', mode: 'deep',
      sections: [section], formatVersion: 4, interaction: { sources: [source], components: {} } };
    const { graph, context: { repo } } = geometryFixture('angle');
    question.simulation = graph.geometry;
    const oldLesson = { ...reading, id: randomUUID(), mode: 'guided', interaction: undefined,
      sections: [{ ...section, simulation: graph.geometry, repository: { key: 'repoData', title: 'Angle implementation',
        markdown: 'Locate the angle conversion.', evidence: [], searched: [] } }, { key: 'questions', questions: [
        { id: 'old-question', prompt: 'Explain the observed angle.', rubric: 'Use the complement.', objective: 'Connect the two readings.' },
      ] }] };
    const failedCard = { ...reading, id: randomUUID(), sections: [{ key: 'mechanism', title: 'Mechanism', markdown: 'Retained prose.' }],
      interaction: { components: { formula: { status: 'failed', error: 'Original formula error' } } } };
    const mapping = { ...failedCard, id: randomUUID(), repoId: repo.id, interaction: { components: {
      graph: { status: 'ready', data: { ...graph, focus: graph.nodes[0].id } },
      formula: { status: 'ready', data: { ...graph.geometry, module: 'unknown' } },
      formula2: { status: 'ready', data: { ...graph.geometry, module: graph.nodes[0].id } },
    } } };
    const oldCard = { ...failedCard, id: randomUUID(), formatVersion: 3 };
    const repository = { key: 'angle', title: 'Angle study', searched: [], evidence: [], markdown: 'Inspect the angle.', walkthrough: graph };
    const repoJob = { ...reading, id: randomUUID(), mode: 'repo', repoId: repo.id, interaction: undefined,
      sections: [{ ...section, simulation: undefined, repository }] };
    const skim = { ...reading, id: randomUUID(), mode: 'skim', interaction: undefined };
    const guided = { ...reading, id: randomUUID(), mode: 'guided', updated: '2025-06-15T12:00:00Z', interaction: undefined, generationLanguage: 'en', guidedVersion: 1,
      guidedPlan: { paper: { paperId: id, versionId, title: 'Scores', version: 'v1' }, modules: [module], missing: [] },
      guidedPosition: { moduleId: module.id, questionId: question.id }, guidedExercise: { questions: {}, attempts: [], repairStack: [] } };
    const temperature = { ...question, simulation: {
      title: 'Temperature scaling', objective: 'Compare a fixed logit at different temperatures.',
      prediction: 'How does increasing temperature affect the scaled logit?', explanation: 'Divide the logit by temperature.',
      latex: 's=L/T', inputs: [{ id: 'T', label: 'Temperature', min: 1, max: 4, step: 1, value: 1 },
        { id: 'L', label: 'Logit', min: 2, max: 8, step: 1, value: 6 }],
      steps: [{ id: 'scaled', label: 'Scaled logit', expr: ['div', 'L', 'T'] }], outputs: ['scaled'], bars: ['scaled'],
      curve: { input: 'T', output: 'scaled' },
    }, rubric: 'Compare two temperatures at fixed logit and explain the change.',
    prompt: { en: 'How does temperature affect the scaled logit?', zh: '温度如何影响缩放结果？' } };
    const temperatureModule = { ...module, title: 'Temperature scaling', evidence: [{ kind: 'paper', page: 1, quote: formulaQuote }],
      objective: 'Explain how the inputs affect the scaled logit.', passCriteria: 'Use the requested conditions and explain the ratio.' };
    const temperatureJob = { ...guided, updated: '2024-06-15T12:00:00Z', id: randomUUID(), guidedPlan: { ...guided.guidedPlan,
      modules: [{ ...temperatureModule, questions: [temperature] }] } };
    const joint = { ...temperature, prompt: { en: 'What happens when logit and temperature both double?', zh: '两者同时加倍会怎样？' },
      rubric: 'Use both joint settings and explain why the ratio is invariant.' };
    const jointJob = { ...temperatureJob, id: randomUUID(), updated: '2023-06-15T12:00:00Z', guidedPlan: {
      ...guided.guidedPlan, modules: [{ ...temperatureModule, questions: [joint] }] } };
    const library = await openLibrary(directory);
    const legacyAttempt = { id: randomUUID(), targetId: question.id, questionId: question.id, depth: 0,
      answer: quote, connectionId, status: 'running', created: '2026-11-29T12:00:00Z' };
    const legacy = { ...guided, id: randomUUID(), guidedExercise: { ...guided.guidedExercise, attempts: [legacyAttempt] } };
    try {
      library.put('papers', { id, title: 'Scores', versionId, versions: [{ id: versionId, name: 'Scores.pdf', pages: 1 }], repos: [repo] });
      library.put('connections', { id: connectionId, provider: 'openai', credential: 'vault', label: 'Test model', model: 'fixture' });
      for (const job of [skim, reading, repoJob, oldLesson, failedCard, oldCard, mapping]) library.put('jobs', job);
      library.put('jobs', temperatureJob);
      library.put('jobs', jointJob);
      library.put('jobs', guided);
      library.put('jobs', legacy);
      await mkdir(library.path(id, ''));
      await writeFile(library.path(id, versionId + '.pdf'), pdf);
      await writeFile(library.path(id, versionId + '.json'), JSON.stringify([paperText]));
    } finally { library.close(); }

    let finishFeedback;
    let calls = 0;
    const prompts = [];
    const supplements = [];
    const options = { directory, vault: { get: async () => 'fixture' }, remoteFetch: async (url, init) => {
      const prompt = JSON.parse(init.body).input;
      if (prompt.startsWith('Complete only this selected teaching demonstration.')) {
        supplements.push(JSON.parse(prompt.split('\n').at(-1)).target);
        const text = JSON.stringify({ steps: [{ title: 'Full turn', operation: 'Compare the two angles.', evidence }] });
        return new Response('data: ' + JSON.stringify({ type: 'response.output_text.delta', delta: text }) +
          '\n\ndata: {"type":"response.completed"}\n\n', { headers: { 'content-type': 'text/event-stream' } });
      }
      calls++;
      prompts.push(JSON.parse(JSON.parse(init.body).input.split('\n\n').at(-1)));
      const submitted = prompts.at(-1);
      const multi = submitted.targets[0].rubric === joint.rubric;
      const status = calls === 2 ? 'partial' : multi && !submitted.fragments ? 'unverified' : 'passed';
      const temp = submitted.targets[0].observationInputs.some(input => input.id === 'T');
      const cited = (submitted.fragments ?? [submitted]).flatMap(fragment => fragment.observations ?? []);
      const observation = multi ? { kind: 'multiVariable', status: 'sufficient', citations: [1, 2],
        feedback: 'The two cited joint settings double both inputs.' } : temp ? { kind: 'singleComparison', variable: 'T',
        status: cited.length ? 'sufficient' : 'insufficient', citations: cited.length > 2 ? [1, 3] : cited.map((_, i) => i + 1),
        feedback: 'At fixed logit, the two readings support the comparison.' } :
        { kind: 'explanation', status: 'notRequired', citations: [], feedback: 'The angle conversion can be explained directly.' };
      const opening = temp ? 'Checking the ratio.' : 'Checking the angles.';
      const beginning = '{"markdown":"' + opening;
      const result = JSON.stringify({ markdown: opening + '\n\n' + (status !== 'passed' ? 'Explain the reason for the result.' : 'Your explanation supports the result.'), assessments: [{
        targetId: question.id, understanding: { status, met: status === 'unverified' ? [] : [temp ? 'Scaled logit' : 'Angle conversion'],
          missing: status === 'passed' ? [] : ['Reason'], excerpts: status === 'unverified' ? [] : [submitted.answer.includes(quote) ? quote : submitted.answer] },
        evidence: temp ? temperatureModule.evidence : evidence, english: null, observation,
      }], repair: status === 'passed' ? null : { markdown: 'Explain the calculation.', prompt: submitted.targets[0].prompt, rubric: submitted.targets[0].rubric, answerLanguage: 'any' }, example: null });
      return new Response(new ReadableStream({ start(controller) {
        const send = event => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
        send({ type: 'response.output_text.delta', delta: beginning + '\\n\\n' });
        finishFeedback = () => {
          send({ type: 'response.output_text.delta', delta: calls === 1 ? 'incomplete' : result.slice(beginning.length + 4) });
          send({ type: 'response.completed' });
          controller.close();
        };
        if (calls > 1) finishFeedback();
      } }), { headers: { 'content-type': 'text/event-stream' } });
    } };
    app = await createApp(options);
    const link = job => app.url + '/?paper=' + id + '&job=' + job.id;
    const scheme = (page, value) => page.waitForFunction(value =>
      getComputedStyle(document.documentElement).colorScheme === value, value);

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
      for (const item of [page.locator('.preference-disclosure'), article.getByRole('heading', { name: section.title }), article.getByText(/Compare 分数/).locator('.katex-html'),
        article.getByText('score[i]', { exact: true }), article.getByText(/Compare 分数/)]) await assertReadable(item);
    }
    await scheme(page, 'dark');
    await checkReading();
    assert.equal(await displayPreference(page, 'theme'), 'system');
    await displayPreference(page, 'theme', 'light');
    await scheme(page, 'light');
    await checkReading();
    await displayPreference(page, 'theme', 'system');
    await scheme(page, 'dark');
    await displayPreference(page, 'interface', 'en');
    await page.getByRole('button', { name: 'Display settings', exact: true }).waitFor();
    await page.emulateMedia({ colorScheme: 'light' });
    await scheme(page, 'light');
    await checkReading();
    const slider = page.getByRole('slider', { name: 'Adjust Candidate A' });
    await slider.press('End');
    const value = await slider.inputValue();
    assert.equal(value, '4');
    const firstBar = page.locator('.lab-bars li i').first();
    const chartColor = () => firstBar.evaluate(bar => getComputedStyle(bar).backgroundColor);
    const dayChart = await chartColor();
    await page.getByText('Figures and tables in the paper', { exact: true }).click();
    await page.getByText(/Original figure 1/i).click();
    const figure = page.getByRole('img', { name: 'Score legend' });
    await figure.evaluate(img => img.decode());
    async function paperPixels() {
      // Opening the header settings moves the viewport. Rasterize both measurements at the same scroll position.
      await figure.evaluate(async img => {
        img.scrollIntoView({ block: 'center', behavior: 'instant' });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      return (await figure.screenshot()).toString('base64');
    }
    const dayFigure = await paperPixels();
    await displayPreference(page, 'theme', 'dark');
    await scheme(page, 'dark');
    await checkReading();
    assert.equal(await slider.inputValue(), value);
    assert.notEqual(await chartColor(), dayChart);
    const nightFigure = await paperPixels();
    const sameFigure = await page.evaluate(async captures => {
      const [day, night] = await Promise.all(captures.map(async capture => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + capture;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width - 4;
        canvas.height = image.height - 4;
        const context = canvas.getContext('2d');
        context.drawImage(image, -2, -2);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      }));
      // Exclude the themed frame and allow one RGB level of antialias rounding during recomposition.
      return day.width === night.width && day.height === night.height &&
        day.data.every((channel, i) => Math.abs(channel - night.data[i]) <= 1);
    }, [dayFigure, nightFigure]);
    assert.ok(sameFigure, 'The displayed original figure changed color');
    await page.getByRole('heading', { name: section.title }).waitFor();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.emulateMedia({ colorScheme: 'light' });
    await scheme(page, 'dark');
    await page.goto(link(repoJob));
    const ray = page.getByRole('slider', { name: graph.geometry.inputs[0].label });
    await ray.press('ArrowLeft');
    const angle = await ray.inputValue();
    await page.getByRole('button', { name: new RegExp(graph.nodes[1].title) }).click();
    const rayLine = page.locator('.geometry svg line').last();
    const rayColor = () => rayLine.evaluate(line => getComputedStyle(line).stroke);
    const nightDrawing = await rayColor();
    await displayPreference(page, 'theme', 'light');
    await scheme(page, 'light');
    assert.equal(await ray.inputValue(), angle);
    assert.equal(await page.getByRole('button', { name: new RegExp(graph.nodes[1].title) }).getAttribute('aria-pressed'), 'true');
    assert.notEqual(await rayColor(), nightDrawing);
    const pinned = graph.nodes[1].evidence.find(item => item.kind === 'code').url;
    await page.locator('.repository-workbench .evidence-trigger').click();
    const dialog = page.getByRole('dialog');
    assert.equal(await dialog.getByRole('link').getAttribute('href'), pinned);
    await page.keyboard.press('Escape');
    await page.goto(link(skim));
    await page.getByRole('heading', { name: section.title }).waitFor();
    await displayPreference(page, 'theme', 'dark');
    await scheme(page, 'dark');
    await context.close();
    context = await launch('light');
    const reopened = await context.newPage();
    reopened.setDefaultTimeout(10000);
    reopened.on('pageerror', error => errors.push(error.message));
    await reopened.goto(app.url);
    await reopened.getByRole('button', { name: 'Scores', exact: true }).click();
    await reopened.getByRole('tab', { name: 'Reading history' }).click();
    await reopened.getByRole('button', { name: /Guided deep read.*2025/ }).click();

    assert.equal(await displayPreference(reopened, 'theme'), 'dark');
    await scheme(reopened, 'dark');
    const answer = reopened.getByRole('textbox', { name: 'Your answer' });
    await answer.fill(quote);
    const button = name => reopened.getByRole('button', { name, exact: true });
    const field = reopened.getByRole('spinbutton', { name: graph.geometry.inputs[0].label });
    await reopened.setViewportSize({ width: 1600, height: 1000 });
    await field.fill('259');
    const diagram = reopened.locator('.geometry svg');
    const plotted = await diagram.elementHandle();
    const substitutions = reopened.locator('.lab-substitutions');
    for (const reducedMotion of ['no-preference', 'reduce']) {
      await reopened.emulateMedia({ reducedMotion });
      for (const index of [1, 2]) {
        const step = substitutions.getByRole('button').nth(index);
        await step.scrollIntoViewIfNeeded();
        await step.focus();
        const scrollOffsets = () => step.evaluate(el => {
          const offsets = [];
          for (; el; el = el.parentElement) offsets.push(el.scrollTop);
          return offsets;
        });
        const before = await scrollOffsets();
        // Sample the visible explanation while Motion can use either JS or native animation.
        const frame = await step.evaluateHandle(el => {
          const sample = {};
          el.addEventListener('click', () => {
            const explanation = el.closest('dt').nextElementSibling;
            const start = performance.now();
            let moved = false;
            function observe() {
              const style = getComputedStyle(explanation);
              const y = new DOMMatrixReadOnly(style.transform === 'none' ? undefined : style.transform).m42;
              moved ||= y > 0 || Number(style.opacity) < 1;
              if (performance.now() - start < 300) requestAnimationFrame(observe);
              else Object.assign(sample, { moved, settled: y === 0 && Number(style.opacity) === 1 });
            }
            requestAnimationFrame(observe);
          }, { once: true });
          return sample;
        });
        await step.press('Enter');
        await reopened.waitForFunction(sample => 'settled' in sample, frame);
        assert.deepEqual(await frame.jsonValue(), { moved: reducedMotion === 'no-preference', settled: true });
        await frame.dispose();
        assert.equal(await step.getAttribute('aria-pressed'), 'true');
        assert.ok(await step.evaluate(el => el === document.activeElement));
        assert.deepEqual(await scrollOffsets(), before);
        assert.ok(await plotted.evaluate(el => el.isConnected));
        assert.equal(await field.inputValue(), '259');
        assert.equal(await reopened.locator('.lab-results output').innerText(), '101');
        assert.equal(await answer.inputValue(), quote);
      }
    }
    await button('Expand focus workspace').click();
    const visibleInViewport = locator => locator.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
    });
    for (const locale of ['zh', 'en']) {
      await displayPreference(reopened, 'interface', locale);
      for (const theme of ['light', 'dark']) {
        await displayPreference(reopened, 'theme', theme);
        await scheme(reopened, theme);
        const composer = reopened.getByRole('textbox', { name: /Your answer|你的回答/ });
        assert.ok(await visibleInViewport(composer));
        assert.equal(await composer.inputValue(), quote);
        assert.ok(await visibleInViewport(reopened.getByText(question.prompt[locale], { exact: true })));
        assert.equal(await field.inputValue(), '259');
        await field.fill('221');
        await reopened.getByRole('slider').press('ArrowLeft');
        await button(/Return to inline demo|收回到正文/).press('Enter');
        assert.equal(await field.inputValue(), '220');
        assert.equal(await reopened.locator('.lab-results output').innerText(), '140');
        assert.equal(await composer.inputValue(), quote);
        assert.ok(await reopened.getByRole('button', { name: /Submit answer|提交作答/ }).isEnabled());
        await field.fill('259');
        await button(/Expand focus workspace|展开专注工作台/).press('Enter');
      }
    }
    await reopened.setViewportSize({ width: 580, height: 900 });
    await button('Dialogue').click();
    assert.equal(await field.isVisible(), false);
    assert.ok(await visibleInViewport(answer));
    await button('Learning route').click();
    await button('Conversation').click();
    await button('Reading follow-up').click();
    const sideQuestion = reopened.getByRole('complementary', { name: 'Reading follow-up' }).getByRole('textbox').last();
    await sideQuestion.fill('Where is this discussed?');
    await button('Hide sidebar').click();
    await button('Reading follow-up').click();
    assert.equal(await sideQuestion.inputValue(), 'Where is this discussed?');
    await button('Hide sidebar').click();
    await button('Demo').click();
    assert.equal(await field.inputValue(), '259');
    assert.equal(await button(graph.geometry.steps.at(-1).label).getAttribute('aria-pressed'), 'true');
    assert.equal(await button('Return to inline demo').getAttribute('aria-expanded'), 'true');
    assert.equal(await answer.inputValue(), quote);
    assert.equal(calls, 0);
    await displayPreference(reopened, 'theme', 'system');
    await scheme(reopened, 'light');
    assert.equal(await answer.inputValue(), quote);
    await reopened.emulateMedia({ colorScheme: 'dark' });
    await scheme(reopened, 'dark');
    const api = app.url + '/api/jobs/' + guided.id;
    const { token } = await (await fetch(app.url + '/api/session')).json();
    const headers = { 'x-papermaster-session': token, 'content-type': 'application/json' };
    const values = { raw: 259 };
    const valid = { questionId: question.id, targetId: question.id, step: 'inner', mode: 'expanded', scenario: null,
      values, readings: solveDemo(graph.geometry, values) };
    for (const invalid of [undefined, { ...valid, questionId: module.id }, { ...valid, targetId: module.id },
      { ...valid, step: 'missing' }, { ...valid, mode: 'other' }, { ...valid, scenario: 42 },
      { ...valid, values: {} }, { ...valid, values: { raw: 361 } }, { ...valid, values: { raw: '259' } },
      { ...valid, values: { ...values, extra: 0 } }, { ...valid, problem: 'invented' },
      { ...valid, readings: { ...valid.readings, inner: 140 } }]) {
      const response = await fetch(api + '/guided-exercise', { method: 'POST', headers, body: JSON.stringify({
        action: 'submit', answer: quote, targetId: question.id, afterAttemptId: null, demoState: invalid,
      }) });
      assert.equal(response.status, 422);
      assert.equal((await response.json()).code, 'invalid_demo_state');
    }
    for (const observations of [null, {}, [valid, { ...valid, readings: {} }], [{ ...valid, targetId: module.id }]]) {
      const response = await fetch(api + '/guided-exercise', { method: 'POST', headers, body: JSON.stringify({
        action: 'submit', answer: quote, targetId: question.id, afterAttemptId: null, demoState: valid, observations,
      }) });
      assert.equal(response.status, 422);
    }
    const liveVector = await reopened.locator('.lab-substitutions dd').filter({ hasText: /^arm =/ }).locator('output').textContent();
    const before = await (await fetch(api, { headers })).json();
    assert.equal(before.guidedProgress.verified, 0);
    assert.deepEqual(before.guidedExercise.attempts, []);
    assert.equal(calls, 0);
    await button('Record this observation').click();
    const submission = reopened.waitForRequest(req => req.url().endsWith('/guided-exercise') && req.method() === 'POST');
    await reopened.getByRole('button', { name: 'Submit answer' }).click();
    const { demoState } = (await submission).postDataJSON();
    assert.deepEqual([demoState.questionId, demoState.targetId, demoState.values.raw, demoState.readings.inner,
      demoState.step, demoState.mode], [question.id, question.id, 259, 101, 'inner', 'expanded']);
    await reopened.getByText('Checking the angles.', { exact: true }).waitFor();
    await displayPreference(reopened, 'theme', 'light');
    await scheme(reopened, 'light');
    await reopened.getByText(question.prompt.en, { exact: true }).waitFor();
    await button('Demo').click();
    await field.fill('220');
    await button('Dialogue').click();
    finishFeedback();
    await button('Retry feedback').click();
    await button('Submit expanded answer').waitFor();
    assert.deepEqual(prompts[0].demoState, demoState);
    assert.deepEqual(prompts[0].observations, [demoState]);
    assert.deepEqual(prompts[1], prompts[0]);
    await button('Record this observation').click();
    await answer.fill('Subtract 220 from a full turn to obtain 140.');
    await button('Submit expanded answer').click();
    await button('View learning report').waitFor();
    assert.deepEqual(prompts[2].fragments.map(item => item.demoState.values.raw), [259, 220]);
    assert.deepEqual(prompts[2].fragments.map(item => item.observations.map(o => o.values.raw)), [[259], [220]]);
    assert.equal(prompts[2].demoState.readings.inner, 140);
    const port = Number(new URL(app.url).port);
    await app.close();
    app = await createApp({ ...options, port });
    await reopened.goto(link(guided));
    await button('Dialogue').click();
    const disclosures = reopened.getByText('Demo at submission', { exact: true });
    for (const [index, raw, inner] of [[0, 259, 101], [1, 220, 140]]) {
      const summary = disclosures.nth(index);
      await summary.click();
      const details = summary.locator('..');
      if (index === 0) assert.ok(await details.getByText(liveVector, { exact: true }).isVisible());
      assert.ok(await details.getByText(String(raw), { exact: true }).first().isVisible());
      assert.ok(await details.getByText(String(inner), { exact: true }).isVisible());
    }
    assert.equal(await disclosures.count(), 2);
    assert.equal(calls, 3);

    // Retry an interrupted pre-snapshot answer, even when a client sends current control values.
    await reopened.goto(link(legacy));
    await button('Dialogue').click();
    await button('Retry feedback').waitFor();
    await captureSurface(reopened, 'guided');
    assert.equal(await disclosures.count(), 0);
    const { token: restartedToken } = await (await fetch(app.url + '/api/session')).json();
    const retry = await fetch(app.url + '/api/jobs/' + legacy.id + '/guided-exercise', { method: 'POST',
      headers: { ...headers, 'x-papermaster-session': restartedToken }, body: JSON.stringify({ action: 'retry',
        targetId: question.id, afterAttemptId: legacyAttempt.id, demoState: valid }) });
    assert.equal(retry.status, 202);
    const [retried] = (await retry.json()).guidedExercise.attempts;
    assert.deepEqual([retried.id, retried.created, retried.demoState], [legacyAttempt.id, legacyAttempt.created, undefined]);
    await reopened.reload();
    await button('View learning report').waitFor();
    assert.equal(prompts[3].demoState, undefined);

    await reopened.goto(link(mapping));
    for (const name of ['formula', 'formula2']) {
      const card = reopened.locator('[data-reading-figure="' + name + '"]');
      await card.getByRole('button', { name: 'Expand focus workspace' }).click();
      if (name === 'formula') {
        await card.getByText('Implementation not located in this revision').waitFor();
        assert.equal(await card.locator('a.module-source').count(), 0);
      } else {
        assert.equal(await card.locator('a.module-source').getAttribute('href'), graph.nodes[0].evidence.find(item => item.kind === 'code').url);
      }
    }
    for (const job of [failedCard, oldCard]) {
      await reopened.goto(link(job));
      const card = reopened.locator('[data-reading-figure="formula"]');
      await card.getByText('Original formula error', { exact: true }).waitFor();
      assert.ok(await card.getByRole('button', { name: /Retry/ }).isEnabled());
      assert.equal(await card.getByRole('button', { name: /Complete this demo/ }).count(), Number(job === oldCard));
    }
    await reopened.setViewportSize({ width: 1600, height: 1000 });
    await reopened.goto(link(oldLesson));
    const legacyAnswer = reopened.getByRole('textbox', { name: 'Your answer' });
    await legacyAnswer.fill('My draft about the two angles.');
    await field.fill('259');
    assert.deepEqual(supplements, []);
    const complete = reopened.getByRole('button', { name: 'Complete this demo' });
    await complete.click();
    await reopened.getByText('Full turn', { exact: true }).first().waitFor();
    assert.equal(supplements.length, 1);
    assert.equal(supplements[0].title, 'Angle implementation');
    assert.equal(await legacyAnswer.inputValue(), 'My draft about the two angles.');
    assert.equal(await field.inputValue(), '259');
    assert.ok(await reopened.getByText('Connect the two readings.').isVisible());
    await reopened.setViewportSize({ width: 580, height: 900 });
    await button('Dialogue').click();
    assert.equal(await field.isVisible(), false);
    assert.ok(await visibleInViewport(legacyAnswer));
    assert.ok(await visibleInViewport(reopened.getByText('Explain the observed angle.')));
    await displayPreference(reopened, 'theme', 'light');
    await button('Demo').click();
    assert.equal(await field.inputValue(), '259');
    assert.equal(await legacyAnswer.inputValue(), 'My draft about the two angles.');
    const skip = reopened.waitForResponse(response => response.url().endsWith('/' + oldLesson.id + '/skip'));
    await button('Defer the original question').click();
    assert.equal((await (await skip).json()).skipped, 1);
    await reopened.getByText('This round is complete.').waitFor();
    assert.equal(calls, 4);
    await reopened.goto(link(oldLesson));
    await reopened.getByText('Full turn', { exact: true }).first().waitFor();
    assert.equal(supplements.length, 1);

    await reopened.goto(app.url + '/?paper=' + id + '&pdf=' + versionId);
    const evidencePage = await context.newPage();
    await evidencePage.goto(app.url + '/?paper=' + id + '&pdf=' + versionId + '&page=1');
    await evidencePage.waitForFunction(() => document.querySelector('.pinned-pdf-page')?.naturalWidth > 0);
    const original = evidencePage.getByRole('link', { name: /PDF/i });
    const href = await original.getAttribute('href');
    assert.match(href, /#page=1$/);
    await reopened.bringToFront();
    for (const preference of ['dark', 'light']) {
      await displayPreference(reopened, 'theme', preference);
      await scheme(evidencePage, preference);
      assert.equal(await original.getAttribute('href'), href);
      const pending = reopened.waitForEvent('download');
      await reopened.getByRole('button', { name: 'Download original' }).click();
      const downloaded = await pending;
      assert.deepEqual(await readFile(await downloaded.path()), pdf);
    }
    for (const name of ['Main note', 'Related papers']) {
      const tab = reopened.getByRole('tab', { name });
      await tab.click();
      for (const preference of ['dark', 'light']) {
        await displayPreference(reopened, 'theme', preference);
        assert.equal(await tab.getAttribute('aria-selected'), 'true');
        await assertReadable(tab);
      }
    }
    for (const name of ['Method tables', 'Model connection', 'Import a paper']) {
      await reopened.getByRole('button', { name, exact: true }).click();
      for (const preference of ['dark', 'light']) {
        await displayPreference(reopened, 'theme', preference);
        await assertReadable(reopened.getByRole('main').getByRole('heading').first());
      }
    }
    await reopened.goto(app.url);
    await button('Scores').click();
    await reopened.getByRole('tab', { name: 'Reading history' }).click();
    await reopened.getByRole('button', { name: /Guided deep read.*2024/ }).click();
    const control = reopened.getByRole('spinbutton', { name: 'Temperature' });
    const logit = reopened.getByRole('spinbutton', { name: 'Logit' });
    const record = button('Record this observation');
    const comparison = 'Doubling temperature from 1 to 2 halves the scaled logit from 6 to 3.';
    await answer.fill(comparison);
    await button('Submit answer').click();
    await reopened.getByText(/Record two observations with different values of Temperature/).waitFor();
    await reopened.getByText('Explanation · Paper understanding verified', { exact: true }).waitFor();
    assert.deepEqual(prompts.at(-1).observations, []);
    const originalAttempt = (await currentJob(temperatureJob.id)).guidedExercise.attempts[0];
    await button('Demo').click();
    for (const value of ['4', '1', '2']) {
      await control.fill(value);
      if (value === '2') await logit.fill('8');
      await record.click();
    }
    await button('Remove Observation 1').click();
    await control.fill('3');
    await answer.fill('I recorded two settings.');
    await button('Submit expanded answer').click();
    await reopened.getByText(/Hold these changed controls fixed when comparing Temperature: Logit \(6 → 8\)/).waitFor();
    await button('Demo').click();
    await reopened.setViewportSize({ width: 1600, height: 1000 });
    await logit.fill('6');
    const curve = reopened.locator('.lab-curve');
    const line = curve.locator('polyline');
    await line.scrollIntoViewIfNeeded();
    const position = await line.evaluate(el => {
      const { x, y } = new DOMPoint(2, 3).matrixTransform(el.getScreenCTM());
      const bounds = el.closest('.MafsView').getBoundingClientRect();
      return { x: x - bounds.left, y: y - bounds.top };
    });
    await curve.locator('.MafsView').click({ position });
    assert.equal(await control.inputValue(), '2');
    assert.equal(await curve.locator('output').innerText(), '3');
    await record.click();
    await control.fill('3');
    await answer.fill('At fixed logit 6, the readings are 6 and 3.');
    await button('Submit expanded answer').click();
    await button('View learning report').waitFor();
    const submitted = prompts.at(-1);
    assert.equal(submitted.fragments[0].answer, comparison);
    assert.deepEqual(submitted.fragments.map(f => f.observations.map(o => [o.values.T, o.readings.scaled])), [[], [[1, 6], [2, 4]], [[2, 3]]]);
    assert.deepEqual([submitted.demoState.values.T, submitted.demoState.readings.scaled], [3, 2]);
    async function currentJob(id) {
      const { token } = await (await fetch(app.url + '/api/session')).json();
      const res = await fetch(app.url + '/api/jobs/' + id, { headers: { 'x-papermaster-session': token } });
      assert.equal(res.status, 200);
      return res.json();
    }
    const savedAttempts = (await currentJob(temperatureJob.id)).guidedExercise.attempts;
    assert.deepEqual(savedAttempts[0], originalAttempt);
    assert.deepEqual(savedAttempts.map(a => [a.result.assessments[0].observation.status, a.result.assessments[0].understanding.status]),
      [['insufficient', 'passed'], ['insufficient', 'passed'], ['sufficient', 'passed']]);
    await app.close();
    app = await createApp({ ...options, port });
    await reopened.setViewportSize({ width: 580, height: 900 });
    await reopened.goto(link(temperatureJob));
    assert.deepEqual((await currentJob(temperatureJob.id)).guidedExercise.attempts, savedAttempts);
    await button('Dialogue').click();
    for (const [name, index, value, reading] of [['Observation 1', 0, 1, 6], ['Observation 2', 0, 2, 4],
      ['Observation 3', 0, 2, 3], ['Demo at submission', 2, 3, 2]]) {
      const summary = reopened.getByText(name, { exact: true }).nth(index);
      await summary.click();
      const details = summary.locator('..');
      assert.ok(await details.getByText(String(value), { exact: true }).first().isVisible());
      assert.ok(await details.getByText(String(reading), { exact: true }).first().isVisible());
    }
    await reopened.goto(link(jointJob));
    await logit.fill('4');
    await record.click();
    await logit.fill('8');
    await control.fill('2');
    await record.click();
    await answer.fill('The two outputs are both four.');
    await button('Submit answer').click();
    await reopened.getByText('Sufficient observations', { exact: true }).waitFor();
    await reopened.getByText('Explanation · Understanding criteria still to meet', { exact: true }).waitFor();
    await button('Submit expanded answer').waitFor();
    assert.equal((await currentJob(jointJob.id)).guidedProgress.verified, 0);
    await answer.fill('Doubling numerator and denominator leaves their ratio unchanged.');
    await button('Submit expanded answer').click();
    await button('View learning report').waitFor();
    assert.deepEqual(prompts.at(-1).fragments.map(f => f.observations.length), [2, 0]);
    assert.deepEqual(errors, []);
  } finally {
    await context?.close();
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';
import { circumcenter } from '../test/fixtures/circumcenter.mjs';
import { displayPreference } from './display-settings.js';

test('record collinear and valid constructions, retry feedback and reopen independent submission state', t => exercise(t, false));
test('supplement one recorded construction with a collinear observation and reopen both submissions', t => exercise(t, true));

test('Deep read records a degenerate construction in the main note and restores it after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-deep-construction-'));
  let browser, app;
  t.after(async () => {
    await browser?.close();
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const id = randomUUID(), versionId = randomUUID(), jobId = randomUUID();
  const key = 'formulaoverview1';
  const library = await openLibrary(directory);
  try {
    library.put('papers', { id, versionId, title: 'Circumcenters', versions: [{ id: versionId, pages: 1, name: 'Geometry.pdf' }], repos: [] });
    library.put('jobs', { id: jobId, references: [{ id, versionId }], mode: 'deep', status: 'completed', formatVersion: 4,
      sections: [{ key: 'overview', title: 'Circumcenters', markdown: 'Adjust the vertex.\n\n[[FIGURE:' + key + ']]' }],
      interaction: { questionDemos: true, components: { [key]: {
        status: 'ready', chapter: 'overview', primary: true, question: 'When does the center vanish?', data: circumcenter,
      } } } });
    await mkdir(library.path(id, ''));
  } finally { library.close(); }
  app = await createApp({ directory, port: 0 });
  browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' });
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  const open = () => page.goto(app.url + '/?paper=' + id + '&job=' + jobId);
  await open();
  await displayPreference(page, 'interface', 'en');
  const card = page.locator('[data-reading-figure="' + key + '"]');
  await card.getByRole('spinbutton', { name: 'cy' }).fill('0');
  const reason = await card.locator('.geometry .error').innerText();
  assert.match(reason, /O.*平行/);
  await card.getByRole('button', { name: 'Record this trial' }).click();
  const observation = 'The base survives when the center disappears.';
  await card.getByRole('textbox', { name: 'Your observation (optional)', exact: true }).fill(observation);
  await card.getByRole('button', { name: 'Save to the main note' }).click();
  await card.getByText('Added to the main note', { exact: true }).waitFor();
  await card.getByRole('spinbutton', { name: 'cy' }).fill('4');
  await app.close();
  app = await createApp({ directory, port: 0 });
  await open();
  await page.getByRole('tab', { name: 'Main note' }).click();
  await page.waitForFunction(() => document.querySelector('#note-text')?.value.includes('cy = 0'));
  const stored = await page.locator('#note-text').inputValue();
  assert.match(stored, /cy = 0/);
  assert.match(stored, /输出：base = 6/);
  assert.ok(stored.includes(reason) && stored.includes(observation));
  assert.doesNotMatch(stored, /d[ABC] =|undefined/);
});

async function exercise(t, supplement) {
  const finding = 'At fixed base the circumcenter disappears when C reaches AB.';
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-circumcenter-'));
  const browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' });
  let app;
  t.after(async () => {
    await browser.close();
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const id = randomUUID(), versionId = randomUUID(), jobId = randomUUID(), connectionId = randomUUID();
  const quote = 'Parallel bisectors have no unique intersection.';
  const simulation = { ...circumcenter, steps: [...circumcenter.steps, { id: 'centerVector', expr: 'O' }, { id: 'vertexVector', expr: 'C' }],
    marks: [{ type: 'vector', value: 'centerVector' }, { type: 'vector', value: 'vertexVector' }] };
  const question = { id: 'core', answerLanguage: 'any', rubric: quote, simulation,
    prompt: { en: 'When is the center undefined?', zh: '何时外心不存在？' } };
  const evidence = [{ kind: 'paper', page: 1, quote }];
  const module = { id: 'geometry', title: 'Geometry', objective: quote, passCriteria: quote, topics: ['idea'], questions: [question], evidence };
  const paper = { id, versionId, title: 'Circumcenters', versions: [{ id: versionId, pages: 1, name: 'Geometry.pdf' }], repos: [] };
  const library = await openLibrary(directory);
  try {
    library.put('papers', paper);
    library.put('connections', { id: connectionId, provider: 'openai', credential: 'vault', label: 'Fixture', model: 'fixture' });
    library.put('jobs', { id: jobId, references: [{ id, versionId }], mode: 'guided', connectionId, sections: [], status: 'completed',
      guidedVersion: 1, guidedPlan: { paper: { paperId: id, versionId, title: paper.title, version: 'v1' }, modules: [module], missing: [] },
      guidedPosition: { moduleId: module.id, questionId: question.id }, guidedExercise: { questions: {}, attempts: [], repairStack: [] } });
    await mkdir(library.path(id, ''));
    await page.setContent('<p>' + quote + '</p>');
    await writeFile(library.path(id, versionId + '.pdf'), await page.pdf());
    await writeFile(library.path(id, versionId + '.json'), JSON.stringify([quote]));
  } finally { library.close(); }
  const prompts = [];
  const options = { directory, port: 0, vault: { get: async () => 'fixture' }, remoteFetch: async (_url, init) => {
    const payload = JSON.parse(JSON.parse(init.body).input.split('\n\n').at(-1));
    prompts.push(payload);
    if (prompts.length === 1) return new Response('retry', { status: 400 });
    const supplementOnly = supplement && Boolean(payload.fragments);
    if (supplementOnly) assert.equal(payload.targets[0].understood, true);
    const feedback = { markdown: payload.demoState.problem || 'The cited positions support the answer.', assessments: [{ targetId: 'core',
      understanding: supplementOnly ? { status: 'unverified', met: [], missing: [quote], excerpts: [] }
        : { status: 'passed', met: [quote], missing: [], excerpts: [quote] }, evidence, english: null,
      observation: { kind: 'singleComparison', variable: 'cy', status: 'sufficient', citations: payload.fragments || payload.observations.length === 2 ? [1, 2] : [1],
        feedback: finding } }], repair: null, example: null };
    const events = [{ type: 'response.output_text.delta', delta: JSON.stringify(feedback) }, { type: 'response.completed' }];
    return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), { headers: { 'content-type': 'text/event-stream' } });
  } };
  app = await createApp(options);
  const open = () => page.goto(app.url + '/?paper=' + id + '&job=' + jobId);
  await open();
  const plot = page.locator('.construction-board');
  const object = id => plot.locator('[aria-label="' + id + '"]');
  await object('C').waitFor();
  const readings = page.locator('.lab-results > [data-selected] output');
  assert.deepEqual(await readings.allTextContents(), ['3', '3', '3', '6']);
  async function drag(cy) {
    await plot.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const start = await object('C').boundingBox();
    const a = await object('A').boundingBox(), b = await object('B').boundingBox();
    const unit = (b.x - a.x) / 6;
    const x = a.x + a.width / 2 + 3 * unit;
    const y = a.y + a.height / 2 - cy * unit;
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(x + 1, y, { steps: 8 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.mouse.move(x, y);
    await page.mouse.up();
    assert.equal(await page.getByRole('spinbutton', { name: 'cy', exact: true }).inputValue(), String(cy));
  }
  await drag(4);
  assert.deepEqual(await readings.allTextContents(), ['3.125', '3.125', '3.125', '6']);
  // Check the rendered intersection against each vertex independently of the readout solver.
  async function point(id) {
    const box = await object(id).boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  }
  const [a, b, c, o] = await Promise.all(['A', 'B', 'C', 'O'].map(point));
  const unit = (b[0] - a[0]) / 6;
  for (const [x, y] of [a, b, c]) assert.ok(Math.abs(Math.hypot(x - o[0], y - o[1]) / unit - 3.125) < 0.03);
  const record = page.getByRole('button', { name: /Record this observation|记录这次观察/ });
  if (supplement) await record.click();
  await drag(0);
  const reason = await page.locator('.formula-lab .error').innerText();
  assert.match(reason, /O.*平行/);
  const vectors = page.locator('.vector-diagram');
  assert.equal(await vectors.getByText('centerVector', { exact: true }).count(), 0);
  assert.ok(await vectors.getByText('vertexVector', { exact: true }).isVisible());
  assert.deepEqual(await readings.allTextContents(), ['6']);
  for (const id of ['O', 'circumcircle']) assert.equal(await object(id).isVisible(), false);
  for (const id of ['A', 'B', 'C', 'p', 'q']) assert.ok(await object(id).evaluate(el => getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden'), id);
  if (!supplement) {
    const cy = page.getByRole('spinbutton', { name: 'cy', exact: true });
    await record.click();
    await cy.fill('4');
    await record.click();
    await cy.fill('0');
    await page.getByRole('spinbutton', { name: 'cx', exact: true }).fill('1');
  }
  await page.getByRole('textbox', { name: /Your answer|你的回答/ }).fill(quote);
  const submission = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/guided-exercise'));
  await page.getByRole('button', { name: /Submit answer|提交作答/ }).click();
  const retry = page.getByRole('button', { name: /Retry feedback|重试反馈/ });
  await retry.waitFor();
  const { observations, demoState } = (await submission).postDataJSON();
  assert.deepEqual(prompts[0].observations, observations);
  assert.deepEqual(prompts[0].demoState, demoState);
  const [degenerate, valid] = supplement ? [demoState, observations[0]] : observations;
  assert.equal(observations.length, supplement ? 1 : 2);
  for (const [state, x] of [[degenerate, 0], [demoState, supplement ? 0 : 1]]) {
    assert.equal(state.problem, reason);
    assert.deepEqual([state.values.cx, state.values.cy, state.readings.base], [x, 0, 6]);
    for (const id of ['O', 'circumcircle', 'dA', 'dB', 'dC']) assert.equal(Object.hasOwn(state.readings, id), false);
  }
  assert.equal(valid.problem, undefined);
  assert.deepEqual([valid.values.cx, valid.values.cy], [0, 4]);
  assert.deepEqual(['dA', 'dB', 'dC', 'base'].map(id => valid.readings[id]), [3.125, 3.125, 3.125, 6]);
  await drag(4);
  assert.ok(await object('O').isVisible());
  assert.ok(await object('circumcircle').isVisible());
  assert.deepEqual(await readings.allTextContents(), ['3.125', '3.125', '3.125', '6']);
  await retry.click();
  if (supplement) {
    await page.getByText(/(观察不足|Insufficient observations).*cy/).waitFor();
    await page.getByText(/(解释 · 论文理解已验证|Explanation · Paper understanding verified)/).waitFor();
    const session = (await (await page.request.get(app.url + '/api/session')).json()).token;
    const progress = async () => (await (await page.request.get(app.url + '/api/jobs/' + jobId,
      { headers: { 'x-papermaster-session': session } })).json()).guidedProgress;
    assert.equal((await progress()).verified, 0);
    assert.deepEqual(prompts[1], prompts[0]);
    await drag(0);
    await record.click();
    await drag(3);
    await page.getByRole('textbox', { name: /Your answer|你的回答/ }).fill('The collinear observation has only the base length.');
    await page.getByRole('button', { name: /Submit expanded answer|提交补充回答/ }).click();
    await page.getByText(/(观察充分|Sufficient observations).*At fixed base the circumcenter disappears/).waitFor();
    assert.equal((await progress()).verified, 1);
    assert.deepEqual(prompts[2].fragments.flatMap(fragment => fragment.observations).map(o => [o.values.cy, o.readings.dC, o.problem]),
      [[4, 3.125, undefined], [0, undefined, reason]]);
    assert.equal(prompts[2].demoState.readings.dC, 3);
  } else {
    await page.getByText(reason, { exact: true }).filter({ visible: true }).first().waitFor();
    await page.getByText(finding).first().waitFor();
    assert.deepEqual(prompts[1], prompts[0]);
  }
  await app.close();
  app = await createApp(options);
  await open();
  if (supplement) {
    const disclosure = page.getByText(/Demo at submission|作答时的演示/).first();
    await disclosure.click();
    const saved = disclosure.locator('..');
    assert.ok(await saved.getByText(reason, { exact: true }).isVisible());
    assert.equal(await saved.getByText('dC', { exact: true }).count(), 0);
    const cited = page.getByText(/^(Observation|观察) 2$/).first();
    await cited.click();
    assert.ok(await cited.locator('..').getByText(reason, { exact: true }).isVisible());
    const supplementState = page.getByText(/Demo at submission|作答时的演示/).last();
    await supplementState.click();
    const radius = supplementState.locator('..').getByText('dC', { exact: true }).locator('..');
    assert.equal(await radius.locator('dd').innerText(), '3');
  } else {
    for (const [label, state] of [[/^(Observation|观察) 1$/, degenerate], [/^(Observation|观察) 2$/, valid],
      [/Demo at submission|作答时的演示/, demoState]]) {
      const disclosure = page.locator('summary').filter({ hasText: label }).first();
      await disclosure.click();
      const saved = disclosure.locator('..');
      for (const id of ['cx', 'cy', 'base', 'dA', 'dB', 'dC']) {
        const term = saved.locator('dt').filter({ hasText: new RegExp('^' + id + '$') });
        const expected = state.readings[id];
        if (expected === undefined) assert.equal(await term.count(), 0);
        else assert.equal(await term.last().locator('+ dd').innerText(), String(expected));
      }
      assert.equal(await saved.getByText(reason, { exact: true }).isVisible(), Boolean(state.problem));
    }
  }
  assert.deepEqual(errors, []);
}

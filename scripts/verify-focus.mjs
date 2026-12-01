import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { geometryFixture } from '../test/fixtures/geometry.mjs';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';
import { parseDemo } from '../server/interaction-schema.js';

const geometries = ['angle', 'area'].map(kind => geometryFixture(kind));
const directory = await mkdtemp(join(tmpdir(), 'papermaster-focus-'));
const paperId = randomUUID(), versionId = randomUUID();
const repo = { id: randomUUID(), url: 'https://github.com/example/fixture', commit: 'a'.repeat(40) };
const date = new Date().toISOString();
const graph = { nodes: [{ id: 'angle', title: 'Measure', code: { file: 'angle.js', line: 14 } }] };
const demo = parseDemo({
  title: 'Reflex angle', module: 'angle', latex: 'b=360-a', objective: 'Explore reflex angles.',
  prediction: 'Predict the smaller angle.', explanation: 'The two angles sum to a full turn.',
  inputs: [{ id: 'a', label: 'Engine angle', value: 240, min: 180, max: 359, step: 1 }],
  steps: [{ id: 'raw', label: 'Measure', expr: 'a' }, { id: 'b', label: 'Return angle', expr: ['sub', 360, 'raw'] }],
  outputs: ['b'], bars: ['b'], scenarios: [{ label: 'Reflex trial', values: { a: 259 }, observe: 'Check the smaller angle.' }],
}, graph);
const db = await openLibrary(directory);
const language = process.env.FIXTURE_LANGUAGE || 'en';
db.put('settings', { id: 'language', interface: language });
db.put('papers', { id: paperId, title: 'Focus fixture', authors: 'Fixture', repos: [repo, ...geometries.map(fixture => fixture.context.repo)], versionId,
  versions: [{ id: versionId, name: 'sample.pdf', pages: 1, date }] });
await mkdir(join(directory, 'papers', paperId));
await writeFile(db.path(paperId, 'note.md'), 'Prior note');
await writeFile(db.path(paperId, repo.id + '.repo.json'), JSON.stringify([
  { name: 'angle.js', content: '[原文件第 14 行起]\nreturn 360 - angle;' },
]));
function job(section, extra) {
  return db.put('jobs', { id: randomUUID(), references: [{ id: paperId, versionId }], created: date, updated: date,
    mode: 'deep', status: 'completed', sections: [{ key: 'mechanism', title: 'Mechanism', ...section }], ...extra });
}
const chapter = job({ markdown: 'Before.\n\n[[PAPERMASTER_DEMO]]\n\nAfter.', simulation: demo,
  sample: [{ title: 'Trace', input: '259', operation: 'Subtract', output: '101' }] });
const figure = job({ markdown: 'Before.\n\n[[FIGURE:formula]]\n\nAfter.' }, { repoId: repo.id, formatVersion: 4,
  interaction: { components: { graph: { status: 'ready', data: graph }, formula: { status: 'ready', data: demo } } } });
const walkthroughs = geometries.map(({ graph, context }) => job({
  markdown: 'Inspect the implementation.\n\n[[FIGURE:repoData]]', repository: {
    key: 'repoData', title: graph.title, graph, evidence: [], searched: context.files.map(file => file.name),
    markdown: 'Saved implementation notes.',
  },
}, { repoId: context.repo.id, integratedRepo: true }));
const area = geometries[1];
const connectionId = randomUUID();
db.put('connections', { id: connectionId, name: 'Focus fixture', provider: 'codex', model: 'fixture' });
const historical = job({ markdown: 'Original lesson.\n\n[[PAPERMASTER_DEMO]]' }, { connectionId });
await writeFile(db.path(paperId, versionId + '.json'), JSON.stringify(['', '', '', area.context.pages[0].text]));
db.close();
const app = await createApp({ directory, codex: {
  generate: async () => ({ model: 'fixture', text: JSON.stringify(area.proposal) }),
} });
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_PATH ? undefined : 'msedge', executablePath: process.env.BROWSER_PATH });
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const errors = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    for (const width of [1600, 480]) {
      await page.setViewportSize({ width, height: 900 });
      for (const record of [chapter, figure]) {
        await page.goto(app.url + '/?paper=' + paperId + '&job=' + record.id + '&chapter=mechanism');
        const button = name => page.getByRole('button', { name, exact: true });
        const trial = button('Reflex trial'), step = button('Return angle');
        const expand = button(/Expand focus workspace|展开专注工作台/);
        const collapse = button(/Return to inline demo|收回到正文/);
        const field = page.getByRole('spinbutton', { name: 'Engine angle' });
        const reading = page.locator('.lab-results output');
        await trial.click();
        await step.click();
        await expand.press('Enter');
        assert.equal(await trial.getAttribute('aria-pressed'), 'true');
        assert.equal(await step.getAttribute('aria-pressed'), 'true');
        assert.equal(await field.inputValue(), '259');
        assert.equal(await reading.textContent(), '101');
        const plot = await page.locator('.lab-visual').boundingBox();
        const result = await reading.boundingBox();
        if (width === 1600) assert.ok(result.x >= plot.x + plot.width);
        else assert.ok(result.y > plot.y + plot.height);
        if (record === figure) {
          const source = page.getByRole('link', { name: /Measure · angle.js L14/ });
          assert.equal(await source.getAttribute('href'), repo.url + '/blob/' + repo.commit + '/angle.js#L14');
          await page.getByText('14  return 360 - angle;', { exact: true }).waitFor();
          if (width === 1600) assert.ok((await source.boundingBox()).x > result.x);
        }
        const bounds = await field.evaluate(el => {
          const root = el.closest('.demo-focus');
          return [root.scrollWidth, root.clientWidth];
        });
        assert.ok(bounds[0] <= bounds[1] + 1);
        await field.fill('221');
        await page.getByRole('slider').press('ArrowLeft');
        await collapse.press('Enter');
        if (record === chapter) {
          await page.getByRole('tab', { name: /Sample trace|样本追踪/ }).click();
          await page.getByRole('tab', { name: /Formula demo|公式演算/ }).click();
        }
        assert.equal(await field.inputValue(), '220');
        assert.equal(await reading.textContent(), '140');
        assert.equal(await page.locator('.lab-bars output').textContent(), '140');
        assert.equal(await step.getAttribute('aria-pressed'), 'true');
        assert.equal(await trial.getAttribute('aria-pressed'), 'false');
      }
      for (const [index, record] of walkthroughs.entries()) {
        const { graph } = geometries[index];
        await page.goto(app.url + '/?paper=' + paperId + '&job=' + record.id + '&chapter=mechanism');
        const card = page.locator('.repository-workbench');
        const step = graph.nodes.at(-1);
        const select = card.getByRole('button', { name: new RegExp(step.title) });
        await select.click();
        const input = graph.geometry.inputs[0];
        const slider = card.getByRole('slider', { name: input.label, exact: true });
        await slider.press('ArrowRight');
        await page.getByRole('button', { name: /Expand focus workspace|展开专注工作台/ }).click();
        assert.equal(await slider.inputValue(), String(input.value + 1));
        assert.equal(await select.getAttribute('aria-pressed'), 'true');
        const output = card.locator('.lab-results > div').filter({ has: page.locator('dt', {
          hasText: graph.geometry.steps.find(item => item.id === graph.geometry.outputs[0]).label,
        }) }).locator('output');
        assert.equal(await output.textContent(), index === 0 ? '74' : '9');
        const mapping = card.getByRole('tab').nth(1);
        await mapping.click();
        const code = step.evidence.find(item => item.kind === 'code');
        await card.getByRole('button', { name: /View the source for this step|查看这一步的源码/ }).click();
        const comparison = card;
        assert.equal(await comparison.locator('.repository-implementation a').getAttribute('href'), code.url);
        assert.equal(await comparison.locator('.repository-implementation pre').textContent(), step.snippet);
        const mappingSlider = card.getByRole('tabpanel', { name: await mapping.innerText() })
          .getByRole('slider', { name: input.label, exact: true });
        await mappingSlider.waitFor({ state: 'visible' });
        await mappingSlider.press('ArrowRight');
        await page.getByRole('button', { name: /Return to inline demo|收回到正文/ }).click();
        assert.equal(await mapping.getAttribute('aria-selected'), 'true');
        await card.getByRole('tab').first().click();
        assert.equal(await slider.inputValue(), String(input.value + 2));
        assert.equal(await output.textContent(), index === 0 ? '73' : '12');
        assert.equal(await select.getAttribute('aria-pressed'), 'true');
      }
      await page.goto(app.url + '/?paper=' + paperId + '&job=' + historical.id + '&chapter=mechanism');
      if (!writes.length) await page.getByRole('button', { name: /Complete this demo|补全此演示/ }).click();
      const workbench = page.locator('.repository-workbench');
      await workbench.getByRole('button', { name: /View the source for this step|查看这一步的源码/ }).click();
      await workbench.getByText(/Implementation unavailable in this revision|当前版本未定位到实现/, { exact: true }).waitFor();
      assert.equal(await workbench.getByRole('button', { name: /Copy selected lines|复制所选行段/ }).count(), 0);
      const widthInput = workbench.getByRole('slider', { name: 'Width', exact: true });
      await widthInput.press('ArrowRight');
      await page.getByRole('button', { name: /Expand focus workspace|展开专注工作台/ }).click();
      assert.equal(await widthInput.inputValue(), '3');
      await widthInput.press('ArrowRight');
      await page.getByRole('button', { name: /Return to inline demo|收回到正文/ }).click();
      assert.equal(await widthInput.inputValue(), '4');
      assert.equal(await workbench.locator('.lab-results > div').filter({ has: page.getByText('Area', { exact: true }) })
        .locator('output').textContent(), '12');
      console.log(language, colorScheme, width, 'chapter, pinned formula, angle, rectangle and historical supplement round trips passed');
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, [app.url + '/api/jobs/' + historical.id + '/demo-supplement/mechanism/chapter']);
} finally {
  await browser?.close();
  await app.close();
  await rm(directory, { recursive: true, force: true });
}

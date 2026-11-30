// Run after npm run build. Set PLAYWRIGHT_MODULE to an installed Playwright
// index.mjs and BROWSER_PATH to the Windows Edge or Chrome executable.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';
import { parseDemo } from '../server/interaction-schema.js';

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE));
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
db.put('papers', { id: paperId, title: 'Focus fixture', authors: 'Fixture', repos: [repo], versionId,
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
const walkthrough = job({ markdown: 'Inspect the implementation.', repository: { key: 'repository', title: 'Angle',
  evidence: [], searched: ['angle.js'], markdown: 'Saved implementation notes.',
  walkthrough: { title: 'Angle walkthrough', demo: 'angle', nodes: [
    { id: 'measure-angle', title: 'Measure angle', operation: 'Measure the reflex angle.' },
    { id: 'return', title: 'Return observation', formula: '360-a', operation: 'Return the smaller angle.',
      snippet: 'return 360 - angle;' },
  ] } } }, { repoId: repo.id });
db.close();
const app = await createApp({ directory });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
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
      await page.goto(app.url + '/?paper=' + paperId + '&job=' + walkthrough.id + '&chapter=mechanism');
      const slider = page.getByRole('slider');
      await slider.focus();
      assert.equal(await slider.inputValue(), '285');
      for (let i = 0; i < 26; i++) await slider.press('ArrowLeft');
      const returnStep = page.getByRole('button', { name: /Return observation/ });
      await returnStep.click();
      await page.getByRole('button', { name: /Expand focus workspace|展开专注工作台/ }).click();
      assert.equal(await slider.inputValue(), '259');
      await page.getByText('101°', { exact: true }).waitFor();
      await page.getByText('return 360 - angle;', { exact: true }).first().waitFor();
      for (let i = 0; i < 39; i++) await slider.press('ArrowLeft');
      await page.getByRole('button', { name: /Return to inline demo|收回到正文/ }).click();
      assert.equal(await slider.inputValue(), '220');
      await page.getByText('140°', { exact: true }).waitFor();
      assert.equal(await returnStep.getAttribute('aria-pressed'), 'true');
      console.log(language, colorScheme, width, 'chapter, pinned formula and repository round trips passed');
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
} finally {
  await browser?.close();
  await app.close();
  await rm(directory, { recursive: true, force: true });
}

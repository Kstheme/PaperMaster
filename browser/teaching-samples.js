import { displayPreference } from './display-settings.js';
import { captureSurface } from './design-evidence.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { openLibrary } from '../server/library.js';
import { assertReadable } from './contrast.js';
import { geometryFixture } from '../test/fixtures/geometry.mjs';
import { softmaxFixture } from '../test/fixtures/softmax.mjs';

test('Geometry, vector transforms and Softmax through the Windows library and reading history', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-samples-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const { graph, paper, context: { repo } } = geometryFixture('angle');
  const library = await openLibrary(directory);
  function seed(paper, mode, section) {
    const { id, versionId, repos } = paper;
    library.put('papers', paper);
    library.put('jobs', { id: crypto.randomUUID(), references: [{ id, versionId }], mode, status: 'completed',
      updated: new Date().toISOString(), repoId: repos[0]?.id, sections: [section] });
  }
  try {
    seed(paper, 'repo', { key: 'repoData', title: graph.title, markdown: '[[FIGURE:repoData]]',
      repository: { key: 'repoData', title: graph.title, graph, markdown: graph.title, evidence: [], searched: [] } });
    const transformVersion = crypto.randomUUID();
    seed({ id: crypto.randomUUID(), title: 'Planar map', versionId: transformVersion,
      versions: [{ id: transformVersion, name: 'Map.pdf', pages: 1 }], repos: [] }, 'deep', {
      key: 'mechanism', title: 'Planar map', markdown: '[[PAPERMASTER_DEMO]]', simulation: {
        title: 'Shear and reflect', latex: 'A v', objective: 'Compare the two endpoints.',
        prediction: 'Which coordinate changes sign?', explanation: 'The second coordinate is reflected.',
        domain: 12, inputs: ['u', 'v', 'k'].map((id, i) => ({ id, label: id, min: -3, max: 3, step: 0.5, value: i + 1 })),
        steps: [{ id: 'source', expr: ['vec', 'u', 'v'] },
          { id: 'mapped', expr: ['matvec', [[1, 'k'], [0, -1]], 'source'] },
          { id: 'horizontal', expr: ['index', 'mapped', 0] }],
        curve: { input: 'k', output: 'horizontal' },
        outputs: ['mapped'], marks: [{ type: 'vector', value: 'source', label: 'Before', drag: ['u', 'v'] },
          { type: 'vector', value: 'mapped', label: 'After' }],
      },
    });
    const versionId = crypto.randomUUID();
    seed({ id: crypto.randomUUID(), title: 'Softmax', versionId, versions: [{ id: versionId, name: 'Scores.pdf', pages: 1 }], repos: [] }, 'deep', { key: 'mechanism', title: 'Softmax', markdown: '[[PAPERMASTER_DEMO]]', simulation: softmaxFixture });
    const scalarWalkthrough = { ...graph, geometry: { ...softmaxFixture, marks: [] },
      nodes: [{ id: 'scores', title: 'Inspect scores', quantities: ['A'] },
        { id: 'weights', title: 'Compare weights', quantities: ['wA', 'wB'] }] };
    seed({ ...paper, id: crypto.randomUUID(), title: 'Scalar walkthrough' }, 'repo', {
      key: 'repoData', title: 'Weights', markdown: '[[FIGURE:repoData]]',
      repository: { key: 'repoData', title: 'Weights', graph: scalarWalkthrough, evidence: [], searched: [] },
    });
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
    const page = await browser.newPage({ reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.goto(url);
    assert.ok(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
    const evidenceDir = process.env.PAPERMASTER_SAMPLE_EVIDENCE;
    async function capture(locator, name) {
      if (!evidenceDir) return;
      await mkdir(evidenceDir, { recursive: true });
      await locator.screenshot({ path: join(evidenceDir, name + '.png') });
    }
    const button = name => page.getByRole('button', { name });
    async function openReading(title, mode) {
      await button(new RegExp('^' + title + '$')).click();
      await page.getByRole('tab', { name: /Reading history|阅读记录/ }).click();
      await button(mode).click();
    }
    for (const locale of ['zh', 'en']) {
      await displayPreference(page, 'interface', locale);
      for (const theme of ['light', 'dark']) {
        await displayPreference(page, 'theme', theme);
        await page.waitForFunction(theme => getComputedStyle(document.documentElement).colorScheme === theme, theme);
        await openReading('Draw2Think', /Repository deep read|关联仓库精读/);
        const slider = page.getByRole('slider', { name: graph.geometry.inputs[0].label });
        const svg = page.locator('.geometry svg');
        await svg.scrollIntoViewIfNeeded();
        const ray = svg.locator('line').last();
        // Rotate the rendered endpoint about the rendered origin, in SVG coordinates.
        const positions = await ray.evaluate(line => {
          const x = line.x1.baseVal.value, y = line.y1.baseVal.value;
          const end = new DOMPoint(line.x2.baseVal.value, line.y2.baseVal.value);
          const r = Math.hypot(end.x - x, end.y - y), theta = 259 * Math.PI / 180;
          return [end, new DOMPoint(x + r * Math.cos(theta), y - r * Math.sin(theta))]
            .map(point => point.matrixTransform(line.getScreenCTM()).toJSON());
        });
        await page.mouse.move(positions[0].x, positions[0].y);
        await page.mouse.down();
        await page.mouse.move(positions[1].x, positions[1].y, { steps: 10 });
        await page.mouse.up();
        assert.equal(await slider.inputValue(), '259');
        const output = page.locator('.repository-sample dd output').last();
        assert.equal(await output.innerText(), '101');
        const disclosure = button(/View the source for this step|查看这一步的源码/);
        assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
        await button(new RegExp(graph.nodes[1].title)).click();
        assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
        await disclosure.press('Enter');
        for (const node of graph.nodes) {
          const step = button(new RegExp(node.title));
          await step.press('Enter');
          assert.equal(await step.getAttribute('aria-pressed'), 'true');
          await assertReadable(step);
          if (node.quantities.includes('arm')) {
            const strokes = await svg.locator('line').evaluateAll(lines => lines.map(el => parseFloat(getComputedStyle(el).strokeWidth)));
            assert.ok(strokes[1] > strokes[0], 'The active moving ray has a thicker stroke than the reference ray');
          }
          await assertReadable(page.locator('.repository-formula .katex-html'));
          const formula = page.locator('.repository-formula annotation');
          assert.equal(await formula.textContent(), node.formula);
          const source = page.locator('.repository-implementation');
          assert.equal(await source.getByRole('link').getAttribute('href'), node.evidence.find(item => item.kind === 'code').url);
          assert.equal(await source.locator('pre').innerText(), node.snippet);
          await assertReadable(source.locator('pre'));
          if (node === graph.nodes[1]) {
            await source.getByText(/Implementation unavailable in this revision|当前版本未定位到实现/).waitFor();
          }
          if (node === graph.nodes[0]) {
            await source.getByRole('button', { name: /Pass observation/ }).click();
            const selected = node.evidence.at(-1);
            assert.equal(await source.getByRole('link').getAttribute('href'), selected.url);
            await source.getByRole('button', { name: /Copy selected lines|复制所选行段/ }).click();
            assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'), selected.raw);
            await source.getByRole('button', { name: /Explain selected lines|解释所选行段/ }).click();
            assert.ok((await page.locator('.reading-context').innerText()).includes(selected.file + ' L1070–L1071'));
            assert.ok(await page.locator('.followup-sidebar form textarea').last().inputValue());
            await page.locator('.followup-header button').click();
            await disclosure.click();
            assert.equal(await page.locator('.repository-implementation pre').count(), 0);
            await disclosure.click();
            assert.equal(await source.getByRole('link').getAttribute('href'), selected.url);
          }
        }
        await button(/Expand focus workspace|展开专注工作台/).press('Enter');
        assert.equal(await slider.inputValue(), '259');
        const degrees = () => ray.evaluate(line => {
          const dx = line.x2.baseVal.value - line.x1.baseVal.value;
          const dy = line.y1.baseVal.value - line.y2.baseVal.value;
          return (Math.round(Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360;
        });
        assert.equal(await degrees(), 259);
        await capture(page.locator('.repository-pair'), 'angle-' + locale + '-' + theme);
        if (locale === 'en' && theme === 'dark') await captureSurface(page, 'geometry', page.locator('.repository-pair'));
        for (let i = 0; i < 39; i++) await slider.press('ArrowLeft');
        await button(/Return to inline demo|收回到正文/).press('Enter');
        assert.equal(await slider.inputValue(), '220');
        assert.equal(await degrees(), 220);
        assert.equal(await output.innerText(), '140');
        assert.equal(await button(/回填观测/).getAttribute('aria-pressed'), 'true');

        await openReading('Planar map', /Deep read|完整精读/);
        const plot = page.locator('.vector-diagram');
        const input = id => page.getByRole('spinbutton', { name: id, exact: true });
        const arrow = name => plot.locator('line[aria-label="' + name + '"]');
        await arrow('Before').waitFor();
        // Infer one graph unit from the initial (1,2) vector, independently of Mafs.
        const unitPixels = () => arrow('Before').evaluate(el => el.x2.baseVal.value);
        let unit = await unitPixels();
        async function checkMap(x, y, k) {
          const expected = [[x, y], [x + k * y, -y]];
          assert.deepEqual(await plot.locator('output').allTextContents(), expected.map(v => '[' + v.join(', ') + ']'));
          const curveMarker = page.locator('.lab-curve .MafsView circle');
          const markerError = await curveMarker.evaluate((marker, [k, horizontal]) => {
            const line = marker.closest('svg').querySelector('polyline');
            const expected = new DOMPoint(k, horizontal).matrixTransform(line.getScreenCTM());
            const bounds = marker.getBoundingClientRect();
            return Math.hypot(expected.x - bounds.x - bounds.width / 2, expected.y - bounds.y - bounds.height / 2);
          }, [k, x + k * y]);
          assert.ok(markerError < 1, 'Curve marker matches the shear parameter and horizontal output');
          const ends = await plot.locator('line[aria-label]').evaluateAll(lines =>
            lines.map(el => [el.x2.baseVal.value, -el.y2.baseVal.value]));
          ends.forEach((point, i) => point.forEach((v, axis) =>
            assert.ok(Math.abs(v / unit - expected[i][axis]) < 0.01, 'Rendered endpoint matches independent transform')));
        }
        await checkMap(1, 2, 3);
        const handle = plot.locator('.mafs-movable-point');
        await handle.scrollIntoViewIfNeeded();
        const box = await handle.boundingBox();
        const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await page.mouse.move(mid.x, mid.y);
        await page.mouse.down();
        await page.mouse.move(mid.x - 2 * unit, mid.y + unit, { steps: 8 });
        await page.mouse.up();
        assert.equal(await input('u').inputValue(), '-1');
        assert.equal(await input('v').inputValue(), '1');
        await checkMap(-1, 1, 3);
        await button(/Expand focus workspace|展开专注工作台/).press('Enter');
        await arrow('Before').waitFor();
        unit = -(await unitPixels());
        await checkMap(-1, 1, 3);
        await input('k').press('ArrowDown');
        await input('v').fill('-2');
        await checkMap(-1, -2, 2.5);
        await button(/Return to inline demo|收回到正文/).press('Enter');
        await arrow('Before').waitFor();
        unit = -(await unitPixels());
        await checkMap(-1, -2, 2.5);
        assert.equal(await input('k').inputValue(), '2.5');

        await openReading('Softmax', /Deep read|完整精读/);
        const score = page.getByRole('slider').first();
        const term = button(/^wA$/);
        await term.press('Enter');
        assert.equal(await term.getAttribute('aria-pressed'), 'true');
        for (const a of [2, 4]) {
          if (a === 4) await score.press('End');
          const z = Math.exp(a) + Math.E + 1;
          const weights = [Math.exp(a), Math.E, 1].map(n => n / z);
          const rounded = values => values.map(n => String(Number(n.toFixed(4))));
          const rows = page.locator('.lab-substitutions dd');
          assert.ok((await rows.first().innerText()).includes('exp(' + a + ')'));
          assert.deepEqual(await rows.locator('output').allTextContents(), rounded([z, ...weights]));
          assert.deepEqual(await page.locator('.lab-results dd output').allTextContents(), rounded(weights));
          await assertReadable(rows.first());
          const bars = page.locator('.lab-bars li');
          assert.deepEqual(await bars.locator('output').allTextContents(), rounded(weights));
          const widths = await bars.evaluateAll(items => items.map(li => li.querySelector('i').getBoundingClientRect().width));
          widths.forEach((w, i) => assert.ok(Math.abs(w / widths[0] - weights[i] / weights[0]) < .015));
        }
        await capture(page.locator('.formula-lab'), 'softmax-' + locale + '-' + theme);
        if (locale === 'en' && theme === 'dark') await captureSurface(page, 'math', page.locator('.lab-stage'));
        t.diagnostic([locale, theme, browser.version(), '259/101 → 220/140; before/after vectors; parameter curve; 3 normalized weights'].join(' | '));
      }
    }
    await openReading('Scalar walkthrough', /Repository deep read/);
    const firstScore = page.getByRole('slider').first();
    await firstScore.press('End');
    const chart = page.locator('.lab-bars');
    const originalChart = await chart.elementHandle();
    await button(/Compare weights/).click();
    assert.equal(await firstScore.inputValue(), '4');
    assert.ok(await originalChart.evaluate(el => el.isConnected));
    const emphasized = await chart.locator('li').evaluateAll(rows => rows
      .filter(row => getComputedStyle(row.querySelector('output')).textDecorationLine.includes('underline'))
      .map(row => row.firstElementChild.textContent));
    assert.deepEqual(emphasized, ['wA', 'wB']);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server.kill();
    await exited;
  }
});

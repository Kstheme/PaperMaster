import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { pdf } from '../test/fixtures/pdf.js';
import { displayPreference } from './display-settings.js';

test('a generated response curve follows the selected coordinate and parameter through reading', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-curve-'));
  const title = 'Logarithmic response';
  const quote = 'The response equals the gain times the natural logarithm of the dose.';
  let generatedDemos = 0;
  const codex = {
    models: async () => [],
    generate: async ({ prompt }) => {
      let chapter = { markdown: quote };
      if (prompt.includes('Section: Method and key formulas')) {
        chapter = { markdown: quote + '\n\n[[FIGURE:formulamechanism1]]', demonstrations: [
          { kind: 'formula', question: 'What happens if gain doubles?', preparation: quote, page: 1, quote },
        ] };
      }
      if (prompt.includes('curve:{input,output}')) {
        generatedDemos += 1;
        assert.ok(prompt.includes(quote));
        chapter = { title, latex: 'r=k\\ln d', objective: quote, prediction: 'What happens if gain doubles?',
            explanation: 'Doubling gain doubles the response.', inputs: [
              { id: 'gain', label: 'Gain', min: 1, max: 4, step: 1, value: 2 },
              { id: 'dose', label: 'Dose', min: 0, max: 8, step: .25, value: 1 },
            ], steps: [{ id: 'response', expr: ['mul', 'gain', ['log', 'dose']] }],
            outputs: ['response'], curve: { input: 'dose', output: 'response' } };
      }
      return { text: JSON.stringify(chapter), model: 'fixture' };
    },
  };
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const app = await createApp({ directory, port: 0, codex });
  const browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' })
    .catch(async error => { await app.close(); throw error; });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const session = await (await page.request.get(app.url + '/api/session')).json();
    const headers = { 'x-papermaster-session': session.token };
    assert.ok((await page.request.post(app.url + '/api/connections', { headers, data: { provider: 'codex' } })).ok());
    assert.ok((await page.request.put(app.url + '/api/settings/first-reading', { headers, data: { skipped: true } })).ok());
    await page.goto(app.url);
    await displayPreference(page, 'interface', 'en');
    await page.locator('#local-pdf').setInputFiles({ name: 'response.pdf', mimeType: 'application/pdf', buffer: pdf(title, quote.repeat(3)) });
    await page.getByRole('button', { name: /^Deep read / }).click();
    await page.getByRole('button', { name: 'Start Core interactive deep read', exact: true }).waitFor();
    await page.getByLabel('Deep read interaction level').selectOption('text');
    await page.getByRole('button', { name: 'Start Quick text-only deep read', exact: true }).click();
    await page.getByRole('heading', { name: 'Quick text-only deep read', exact: true }).waitFor();
    await page.getByRole('tab', { name: /方法与关键公式|Method and key formulas/i }).click();
    const generate = page.getByRole('button', { name: 'Generate interactive example' });
    await generate.waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-reading-figure="formulamechanism1"] button')?.disabled);
    assert.equal(generatedDemos, 0);
    await generate.click();
    const curve = page.locator('.lab-curve');
    const plot = curve.locator('.MafsView');
    const dose = page.getByRole('spinbutton', { name: 'Dose' });
    const gain = page.getByRole('spinbutton', { name: 'Gain' });
    async function check(k, d) {
      assert.equal(Number(await dose.inputValue()), d);
      assert.equal(Number(await gain.inputValue()), k);
      const expected = String(Number((k * Math.log(d)).toFixed(4)));
      assert.equal(await curve.locator('output').innerText(), expected);
      assert.equal(await page.locator('.lab-results output').innerText(), expected);
      assert.equal(await page.locator('.lab-substitutions dd').innerText(), 'response = (' + k + ' × log(' + d + ')) = ' + expected);
      const points = await plot.locator('polyline').evaluate(el => Array.from(el.points, p => [p.x, p.y]));
      assert.ok(points.length >= 100);
      for (const [x, y] of points) assert.ok(x > 0 && Math.abs(y - k * Math.log(x)) < .00001);
      const offset = await plot.evaluate((el, [x, y]) => {
        const point = new DOMPoint(x, y).matrixTransform(el.querySelector('polyline').getScreenCTM());
        const marker = el.querySelector('circle').getBoundingClientRect();
        return Math.hypot(point.x - marker.x - marker.width / 2, point.y - marker.y - marker.height / 2);
      }, [d, k * Math.log(d)]);
      assert.ok(offset < 1, 'marker lies on the independently calculated point');
    }
    await plot.locator('polyline').waitFor();
    assert.equal(generatedDemos, 1);
    await check(2, 1);
    await gain.press('ArrowUp');
    await check(3, 1);
    await plot.scrollIntoViewIfNeeded();
    const box = await plot.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await check(3, 4);
    await page.getByRole('button', { name: 'Expand focus workspace' }).click();
    await dose.press('ArrowUp');
    await check(3, 4.25);
    await page.getByRole('button', { name: 'Return to inline demo' }).click();
    await check(3, 4.25);
    await dose.fill('0');
    assert.equal(await plot.locator('circle').count(), 0);
    assert.equal(await curve.locator('output').count(), 0);
    await dose.press('ArrowUp');
    await check(3, .25);
    await page.getByRole('tab', { name: 'Read', exact: true }).click();
    await page.getByRole('button', { name: /^Deep read / }).click();
    await page.getByLabel('Deep read interaction level').selectOption('core');
    const coreStarted = page.waitForResponse(res => res.url().endsWith('/api/jobs') && res.status() === 202);
    await page.getByRole('button', { name: 'Start Core interactive deep read', exact: true }).click();
    const core = await (await coreStarted).json();
    assert.equal(core.interaction.demoDepth, 'core');
    await page.getByRole('heading', { name: 'Core interactive deep read', exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Method and key formulas' }).click();
    await plot.locator('polyline').waitFor();
    assert.equal(generatedDemos, 2);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await app.close();
  }
});

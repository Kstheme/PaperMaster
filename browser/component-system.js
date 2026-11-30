import { displayPreference } from './display-settings.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';

test('resizing, mobile annotation confirmation and signed scientific quantities', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-controls-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const library = await openLibrary(directory);
  const id = randomUUID(), versionId = randomUUID(), job = randomUUID();
  const quote = 'Signed displacement.';
  try {
    library.put('papers', { id, title: 'Displacement', versionId, versions: [{ id: versionId, pages: 1, name: 'Displacement.pdf' }], repos: [] });
    library.put('jobs', { id: job, mode: 'deep', status: 'completed', updated: new Date().toISOString(),
      references: [{ id, versionId }], sections: [{ key: 'mechanism', title: 'Displacement', markdown: quote + '\n\n[[PAPERMASTER_DEMO]]',
        simulation: { title: 'Displacement', latex: 's=vt', objective: 'Compare opposite directions.', prediction: 'Which direction is negative?', explanation: 'The signs encode direction.',
          inputs: [{ id: 'v', label: 'Velocity', value: 2, min: -4, max: 4, step: 1 }],
          steps: [{ id: 's', label: 'Forward', expr: ['mul','v',1] }, { id: 'r', label: 'Reverse', expr: ['sub',0,'s'] }],
          outputs: ['s','r'], bars: ['s','r'] } }] });
  } finally { library.close(); }
  const app = await createApp({ directory });
  const browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' });
  try {
    const token = (await (await fetch(app.url + '/api/session')).json()).token;
    async function request(path, method, body) {
      const response = await fetch(app.url + '/api/' + path, { method, headers: { 'X-PaperMaster-Session': token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      assert.ok(response.ok, response.status + ' ' + path);
      return response.json();
    }
    const path = 'jobs/' + job + '/highlights';
    const highlight = await request(path, 'POST', { section: 'mechanism', color: 'amber', quote, prefix: '', suffix: '', start: 0, end: quote.length });
    await request(path + '/' + highlight.id, 'PATCH', { annotation: 'Keep this note.' });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(app.url + '/?paper=' + id + '&job=' + job);
    const preferences = page.locator('.preference-disclosure');
    await preferences.waitFor();
    const atTopRight = () => preferences.evaluate(el => {
      const box = el.getBoundingClientRect();
      const header = el.closest('header').getBoundingClientRect();
      return header.right - box.right < 64 && box.top - header.top < 20;
    });
    assert.equal(await atTopRight(), true);
    assert.equal(await page.locator('.display-popover').count(), 0);
    await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' });
    await preferences.press('Enter');
    await page.locator('[data-choice=dark]').click();
    await page.waitForFunction(() => document.getAnimations().some(animation =>
      animation.animationName?.includes('view-transition') && animation.effect.getTiming().duration > 0));
    await page.keyboard.press('Escape');
    await page.locator('.display-popover').waitFor({ state: 'hidden' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await displayPreference(page, 'theme', 'light');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    const splitter = page.getByRole('separator', { name: /论文库宽度|Library width/ });
    await splitter.press('End');
    assert.equal(await splitter.getAttribute('aria-valuenow'), '360');
    await splitter.press('Home');
    assert.equal(await splitter.getAttribute('aria-valuenow'), '184');
    await page.getByRole('button', { name: 'Reverse', exact: true }).click();
    const bars = page.locator('.lab-bars[data-signed=true]');
    assert.equal(await bars.locator('[data-selected=true] output').textContent(), '-2');
    const left = await bars.locator('i').evaluateAll(items => items.map(el => el.style.left));
    assert.deepEqual(left, ['50%', '0%']);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await atTopRight(), true);
    await page.getByRole('button', { name: /显示设置|Display settings/ }).click();
    await displayPreference(page, 'interface', 'en');
    const mark = page.locator('mark.reading-highlight');
    await mark.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Highlight note' });
    assert.equal(await sheet.evaluate(el => el.matches(':modal')), true);
    const remove = sheet.getByRole('button', { name: 'Delete note', exact: true });
    page.once('dialog', dialog => dialog.dismiss());
    await remove.click();
    assert.equal(await sheet.getByRole('textbox').inputValue(), 'Keep this note.');
    page.once('dialog', dialog => dialog.accept());
    await remove.click();
    await sheet.waitFor({ state: 'hidden' });
    const [saved] = await request(path, 'GET');
    assert.equal(saved.annotation, undefined);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.close(); }
});

import { displayPreference } from './display-settings.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { extractPdf, importPaperVersion } from '../server/import.js';
import { createReadingService } from '../server/reading.js';
import { setTimeout as delay } from 'node:timers/promises';
import { openLibrary } from '../server/library.js';
import simulation from '../test/fixtures/adam-first-step.json' with { type: 'json' };

const title = 'Adam: A Method for Stochastic Optimization';
const version = '1412.6980v9';
const digest = 'eab9c73ae2ceda884b94830bda99312254bac4806f6c9f045cbab90721ecda31';
const quote = 'Compute bias-corrected first moment estimate';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('a saved third-paper formula and its original PDF through reading history', async t => {
  const path = process.env.PAPERMASTER_REUSE_PDF;
  assert.ok(path, 'Set PAPERMASTER_REUSE_PDF to the original arXiv:1412.6980v9 PDF (see #84 evidence).');
  const bytes = await readFile(path);
  assert.equal(hash(bytes), digest);
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-reuse-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  const library = await openLibrary(directory);
  let paperId, versionId, jobId;
  try {
    const imported = await importPaperVersion(library, { bytes, title, sourceName: version + '.pdf' });
    paperId = imported.paper.id;
    versionId = imported.versionId;
    const connectionId = randomUUID();
    library.put('connections', { id: connectionId, provider: 'codex', model: 'fixture' });
    const reader = createReadingService(library, {
      resolveEffort: async () => undefined,
      generate: async (_, prompt) => {
        const mechanism = prompt.includes('当前小节：方法与关键公式');
        if (mechanism) {
          assert.ok(prompt.includes('[PDF page 2]'));
          assert.ok(prompt.includes(quote));
        }
        return { model: 'fixture', text: JSON.stringify({ markdown: mechanism
          ? 'Algorithm 1 at the first timestep.\n\n[[PAPERMASTER_DEMO]]' : 'Algorithm overview.',
          ...(mechanism && { simulation, evidence: [{ kind: 'paper', page: 2, quote, label: 'Algorithm 1' }] }) }) };
      },
    });
    try {
      const job = await reader.start({ mode: 'deep', papers: [{ id: paperId, versionId }], connectionId });
      jobId = job.id;
      for (let i = 0; i < 100 && ['queued', 'running'].includes(reader.get(job.id).status); i++) await delay(20);
      assert.equal(reader.get(job.id).status, 'completed');
    } finally { await reader.close(); }
  } finally { library.close(); }

  const app = await createApp({ directory, port: 0 });
  const browser = await chromium.launch({ channel: 'msedge' }).catch(async error => { await app.close(); throw error; });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(10000);
    const button = name => page.getByRole('button', { name, exact: true });
    const snapshot = async (locator, filename) => {
      const output = process.env.PAPERMASTER_REUSE_EVIDENCE;
      if (output) {
        await mkdir(output, { recursive: true });
        await locator.screenshot({ path: join(output, filename) });
      }
    };
    await page.goto(app.url);
    await displayPreference(page, 'interface', 'en');
    await displayPreference(page, 'theme', 'light');
    await button(title).click();
    await page.getByRole('tab', { name: 'Reading history' }).click();
    await page.getByRole('button', { name: /Deep read/ }).click();
    await page.getByRole('tab', { name: '方法与关键公式' }).click();
    const decay = page.getByRole('slider', { name: 'Adjust Decay rate' });
    const step = button('Corrected first moment');
    async function check(decayValue, expected) {
      assert.equal(await decay.inputValue(), decayValue);
      assert.equal(await page.getByRole('slider', { name: 'Adjust Gradient coordinate' }).inputValue(), '4');
      for (const region of ['.lab-results', '.lab-substitutions', '.lab-bars']) {
        assert.deepEqual(await page.locator(region + ' output').allTextContents(), expected);
      }
      const widths = await page.locator('.lab-bars i').evaluateAll(bars => bars.map(bar => bar.getBoundingClientRect().width));
      assert.ok(Math.abs(widths[0] / widths[1] - Number(expected[0]) / 4) < 0.01);
    }
    await check('0.5', ['2', '4']);
    await step.press('Enter');
    await button('Expand focus workspace').press('Enter');
    assert.equal(await step.getAttribute('aria-pressed'), 'true');
    await check('0.5', ['2', '4']);
    await decay.press('ArrowRight');
    await check('0.75', ['1', '4']);
    await snapshot(page.locator('.formula-lab'), 'worked-example.png');
    await button('Return to inline demo').press('Enter');
    assert.equal(await step.getAttribute('aria-pressed'), 'true');
    await check('0.75', ['1', '4']);

    await button('Evidence for this chapter').click();
    const card = page.getByRole('dialog');
    await card.getByText(quote, { exact: true }).waitFor();
    const link = card.getByRole('link', { name: /1412\.6980v9.*2/ });
    assert.equal(await link.getAttribute('href'), '/?paper=' + paperId + '&pdf=' + versionId + '&page=2');
    await snapshot(card, 'chapter-evidence.png');
    const response = page.context().waitForEvent('response', res =>
      new URL(res.url()).pathname.endsWith('/papers/' + paperId + '/pdf/' + versionId) && res.status() === 200);
    const [source, pdfResponse] = await Promise.all([page.waitForEvent('popup'), response, link.click()]);
    const { token } = await (await fetch(app.url + '/api/session')).json();
    const note = await fetch(app.url + '/api/jobs/' + jobId + '/note', { headers: { 'x-papermaster-session': token } });
    assert.equal(note.status, 200);
    const { markdown } = await note.json();
    assert.ok(markdown.includes('https://arxiv.org/pdf/' + version + '#page=2'), markdown);
    assert.ok(markdown.includes(quote));
    const original = source.getByRole('link', { name: /Open this version.+PDF/ });
    await original.waitFor();
    const href = await original.getAttribute('href');
    assert.match(href, /^blob:.*#page=2$/);
    const delivered = await pdfResponse.body();
    assert.equal(hash(delivered), digest);
    const { pages } = await extractPdf(delivered);
    const citedPage = pages[1].replace(/\s+/g, ' ');
    for (const passage of ['Algorithm 1', 'Update biased first moment estimate', quote]) assert.ok(citedPage.includes(passage), passage);
    const [pdf] = await Promise.all([source.waitForEvent('popup'), original.click()]);
    await pdf.waitForURL(href);
    t.diagnostic([process.platform, release(), 'Edge ' + browser.version(), 'page 2 of ' + pages.length, digest].join(' | '));
  } finally {
    await browser.close();
    await app.close();
  }
});

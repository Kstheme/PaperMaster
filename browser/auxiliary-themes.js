import { displayPreference } from './display-settings.js';
import { captureSurface } from './design-evidence.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';
import { assertReadable } from './contrast.js';

const titles = ['Bounded route search', 'Pruned route search', 'Linear route planning'];
const quotes = ['The search prunes routes above the current bound.', 'The planner prunes routes above the current bound.',
  'The planner solves the route problem using linear programming.'];

function modelResult(input) {
  if (input.proposals) return { decisions: input.proposals.map(({ id }) => ({ id, supported: true })) };
  if (input.candidates) {
    const side = ({ paper }) => ({ ...paper, page: 1, quote: quotes[titles.indexOf(paper.title)] });
    return { relations: input.candidates.map(candidate => ({
      kind: candidate.paper.title === titles[1] ? 'shared_mechanism' : 'same_problem_different_methods',
      reason: 'Compare the route planners.', center: side(input.center), candidate: side(candidate),
    })) };
  }
  if (input.items) return { decisions: input.items.map(({ id }) => ({ id, direct: true })) };
  const claim = text => ({ text, state: 'known', evidence: [{ kind: 'paper', page: 1, quote: quotes[0] }] });
  return { rows: [{
    relevance: { kind: 'direct', reason: 'Uses a route bound.', evidence: claim('').evidence },
    metaMethod: { structuralProblem: claim('Route search'), mechanism: claim('Bounded search'), conditions: claim('Bounded costs') },
    practice: claim('Prune routes above the bound'), fields: { name: claim('Route pruning') },
    experiment: { metric: claim('Cost'), comparison: claim('Exhaustive search'), data: claim('Routes'),
      result: claim('Lower cost'), outcome: 'effective' },
  }] };
}

for (const language of ['zh', 'en']) for (const theme of ['light', 'dark']) {
  test('Auxiliary reader workflows in ' + language + ' / ' + theme, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'papermaster-auxiliary-'));
    let browser, app;
    try {
      app = await createApp({ directory, codex: {
        models: async () => [],
        status: async () => ({ mode: 'chatgpt' }),
        generate: async ({ prompt }) => ({ text: JSON.stringify(modelResult(JSON.parse(prompt.split('\n\n').at(-1)))) }),
      } });
      browser = await chromium.launch({ channel: process.env.PAPERMASTER_BROWSER_CHANNEL || 'msedge' });
      const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 900, height: 800 } });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const pdfPage = await browser.newPage();
      const button = name => page.getByRole('button', { name, exact: true });
      const words = (zh, en) => language === 'zh' ? zh : en;
      await page.goto(app.url);
      await displayPreference(page, 'interface', language);

      await displayPreference(page, 'theme', theme);
      await page.waitForFunction(theme => getComputedStyle(document.documentElement).colorScheme === theme, theme);
      const upload = page.getByLabel(words('选择本地 PDF', 'Choose a local PDF'));
      await assertReadable(upload);
      if (language === 'zh' && theme === 'light') await captureSurface(page, 'onboarding');
      await upload.setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('invalid') });
      const alert = page.getByRole('alert');
      assert.ok((await alert.innerText()).includes(words('文件不是 PDF。', 'This file is not a PDF.')));
      await assertReadable(alert);
      await alert.getByRole('button').click();

      for (const [index, title] of titles.entries()) {
        if (index) await button(words('导入论文', 'Import a paper')).click();
        await pdfPage.setContent('<title>' + title + '</title><h1>' + title + '</h1><p>' + quotes[index] +
          '</p><p>We compare the resulting route estimates for a fixed set of cities and travel costs.</p>');
        await upload.setInputFiles({ name: title + '.pdf', mimeType: 'application/pdf', buffer: await pdfPage.pdf() });
        await button(title).waitFor();
        if (!index) {
          const provider = page.getByLabel(words('接入方式', 'Connection type'));
          await assertReadable(provider);
          await provider.selectOption('compatible');
          await provider.selectOption('codex');
          await page.getByLabel(words('连接名称', 'Connection name')).fill('Fixture model');
          await button(words('添加连接', 'Add connection')).click();
          await button(words('跳过引导', 'Skip the guide')).click();
        }
      }

      // Supply completed reading history, as an existing reader would have on disk.
      const library = await openLibrary(directory);
      try {
        for (const { id, versionId } of library.all('papers')) library.put('jobs', {
          id: randomUUID(), references: [{ id, versionId }], mode: 'deep', status: 'completed', updated: new Date().toISOString(),
          sections: [{ key: 'mechanism', title: 'Routes', markdown: 'Compare the route planners.' }],
        });
      } finally { library.close(); }
      const search = page.getByLabel(words('搜索论文库', 'Search the library'));
      await search.fill('no such paper');
      await assertReadable(page.getByText(words('没有匹配的论文。', 'No matching papers.')));
      await search.fill('Bounded');
      await button(titles[0]).click();
      if (language === 'zh' && theme === 'light') await captureSurface(page, 'library');
      assert.equal(await button(titles[0]).getAttribute('aria-current'), 'page');
      await assertReadable(button(titles[0]));

      await page.getByRole('tab', { name: words('主笔记', 'Main note') }).click();
      const note = page.getByLabel('Markdown', { exact: true });
      await note.fill('# Route notes');
      await displayPreference(page, 'theme', theme === 'light' ? 'dark' : 'light');
      assert.equal(await note.inputValue(), '# Route notes');
      await displayPreference(page, 'theme', theme);
      await assertReadable(note);
      if (language === 'zh' && theme === 'light') await captureSurface(page, 'note');
      await button(words('保存笔记', 'Save note')).click();
      await page.getByText(words('查看已保存笔记与出处', 'View the saved note and sources')).click();
      await assertReadable(page.getByRole('heading', { name: 'Route notes' }));

      await button(words('模型连接', 'Model connection')).click();
      await page.getByLabel(words('连接名称', 'Connection name')).fill('Second model');
      await button(words('添加连接', 'Add connection')).click();
      const row = page.getByRole('listitem').filter({ hasText: 'Second model' });
      await row.getByRole('button', { name: words('检查', 'Check') }).click();
      await assertReadable(page.getByText(words('Second model：ChatGPT 已登录，用量未知', 'Second model: ChatGPT is signed in, usage unknown')));
      await row.getByRole('button', { name: words('设为默认', 'Set as default') }).click();
      await assertReadable(row.getByText(words('默认', 'Default'), { exact: true }));
      if (language === 'zh' && theme === 'light') await captureSurface(page, 'connections');

      await button(words('主题方法表', 'Method tables')).click();
      await page.getByLabel(words('新研究主题', 'New research topic')).fill('Route planning');
      await button(words('创建方法表', 'Create method table')).click();
      const version = page.getByRole('checkbox', { name: titles[0] + '.pdf' });
      await version.check();
      await assertReadable(version.locator('..'));
      await button(words('生成候选行', 'Generate candidates')).click();
      await button(words('确认应用', 'Confirm and apply')).click();
      const table = page.getByRole('table');
      await assertReadable(table.getByRole('columnheader', { name: 'Route pruning' }));
      if (language === 'zh' && theme === 'light') await captureSurface(page, 'methods', page.locator('table'));
      await assertReadable(table.getByText(words('有效', 'Effective'), { exact: true }).first());
      await table.getByRole('checkbox', { name: words('交付 Route pruning', 'Deliver Route pruning') }).check();
      await button(words('预览交付', 'Preview delivery')).click();
      await button(words('确认交付', 'Confirm delivery')).click();
      await page.getByText(words('交付快照已生成，可以选择导出格式。', 'Delivery snapshot created. Choose an export format.')).waitFor();

      await button(titles[0]).click();
      await page.getByRole('tab', { name: words('相关论文', 'Related papers') }).click();
      await button(words('生成论文关联', 'Generate relationships')).click();
      const legend = page.getByRole('list', { name: words('关联类型', 'Relationship types') });
      const legendStyles = new Set();
      if (language === 'zh' && theme === 'light') await captureSurface(page, 'relationships');
      for (const [index, kind] of [words('共享关键机制', 'Shared key mechanism'),
        words('同一研究问题、不同方法', 'Same problem, different methods')].entries()) {
        const key = legend.getByText(kind, { exact: true });
        await assertReadable(key);
        const mark = await key.evaluate(item => getComputedStyle(item, '::before').borderTopStyle);
        assert.notEqual(mark, 'none');
        legendStyles.add(mark);
        const node = page.getByRole('button', { name: new RegExp(kind) });
        await assertReadable(node);
        await node.click();
        const heading = page.getByRole('heading', { name: titles[index + 1], exact: true });
        assert.ok(await heading.evaluate(element => document.activeElement === element));
        await assertReadable(heading.locator('..').getByText(quotes[index + 1]));
      }
      assert.equal(legendStyles.size, 2);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await app?.close();
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

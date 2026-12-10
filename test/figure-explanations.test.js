import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { cliModels } from '../server/cli-models.js';
import { AppError } from '../server/errors.js';
import { figureCacheDir, paperSourcesFor, pruneFigureCache, renderPdfPage, sourceAsset, sourceCropBounds, sourcesIn } from '../server/interaction-source.js';
import { injectMissingSourceMarkers, readingContentParts } from '../server/reading-markdown.js';
import { openLibrary } from '../server/library.js';
import { importPaper } from '../server/import.js';
import { createReadingService } from '../server/reading.js';
import { followupService } from '../server/followups.js';
import { createApp } from '../server/http.js';
import { pdf } from './fixtures/pdf.js';

test('sourceCropBounds stops above dense prose and handles full-width vs column captions', () => {
  const dimensions = { width: 612, height: 792 };
  const lines = [
    { top: 80, pieces: [{ x: 50, width: 480, text: 'This is a long continuous paragraph of body text discussing prior methods and baselines in detail.' }], text: 'This is a long continuous paragraph of body text discussing prior methods and baselines in detail.' },
    { top: 96, pieces: [{ x: 50, width: 480, text: 'Another consecutive body prose line explaining the problem formulation before the visual diagram begins.' }], text: 'Another consecutive body prose line explaining the problem formulation before the visual diagram begins.' },
    { top: 220, pieces: [{ x: 160, width: 60, text: 'Encoder' }, { x: 300, width: 60, text: 'Decoder' }], text: 'Encoder Decoder' },
    { top: 340, pieces: [{ x: 60, width: 470, text: 'Figure 1: Overall architecture connecting encoder, routing layer, and output head.' }], text: 'Figure 1: Overall architecture connecting encoder, routing layer, and output head.' },
    { top: 354, pieces: [{ x: 60, width: 320, text: 'Arrows indicate residual feature flow across blocks.' }], text: 'Arrows indicate residual feature flow across blocks.' },
    { top: 410, pieces: [{ x: 60, width: 470, text: 'Table 1: Main benchmark accuracy across three datasets compared against prior baselines.' }], text: 'Table 1: Main benchmark accuracy across three datasets compared against prior baselines.' },
    { top: 440, pieces: [{ x: 60, width: 60, text: 'Method' }, { x: 220, width: 40, text: '78.4' }, { x: 320, width: 40, text: '81.2' }], text: 'Method 78.4 81.2' },
    { top: 520, pieces: [{ x: 50, width: 480, text: 'Following the benchmark table, we now analyze why adaptive routing improves convergence stability.' }], text: 'Following the benchmark table, we now analyze why adaptive routing improves convergence stability.' },
    { top: 536, pieces: [{ x: 50, width: 480, text: 'Second line of analysis paragraph describing variance reduction across random training seeds.' }], text: 'Second line of analysis paragraph describing variance reduction across random training seeds.' },
  ];
  const fig = { id: 'figure-1-1', type: 'figure', number: 1, page: 1, caption: 'Overall architecture connecting encoder, routing layer, and output head.' };
  const tbl = { id: 'table-1-1', type: 'table', number: 1, page: 1, caption: 'Main benchmark accuracy across three datasets compared against prior baselines.' };
  const figBounds = sourceCropBounds(lines, dimensions, fig, [fig, tbl]);
  assert.ok(figBounds.top >= 96 && figBounds.top <= 120, `expected figure top right below prose, got ${figBounds.top}`);
  assert.ok(figBounds.bottom >= 360 && figBounds.bottom <= 408, `expected figure bottom below multi-line caption, got ${figBounds.bottom}`);

  const tblBounds = sourceCropBounds(lines, dimensions, tbl, [fig, tbl]);
  assert.ok(tblBounds.top >= 390 && tblBounds.top <= 410);
  assert.ok(tblBounds.bottom >= 450 && tblBounds.bottom <= 525, `expected table bottom before prose paragraph, got ${tblBounds.bottom}`);
});

test('readingContentParts and injectMissingSourceMarkers align figures with matching paragraphs', () => {
  const sources = [
    { id: 'figure-1-2', type: 'figure', number: 1, page: 2, caption: 'Pipeline overview' },
    { id: 'table-1-4', type: 'table', number: 1, page: 4, caption: 'Main results' },
  ];
  const raw = [
    '### 方法流程',
    '如图 1 所示，编码器先将输入映射到潜空间再送入路由模块。',
    '### 实验结论',
    'Table 1 展示了在两个数据集上的准确率提升。',
  ].join('\n\n');
  const injected = injectMissingSourceMarkers(raw, sources);
  const parts = readingContentParts(injected, { sourceIds: sources.map(s => s.id) });
  assert.equal(parts.length, 4);
  assert.match(parts[0].markdown, /图 1/);
  assert.equal(parts[1].sourceId, 'figure-1-2');
  assert.match(parts[2].markdown, /Table 1/);
  assert.equal(parts[3].sourceId, 'table-1-4');
});

test('paperSourcesFor prefixes IDs only in multi-paper mode', () => {
  const docA = { paper: { id: 'a', title: 'Paper A' }, version: { id: 'va' }, pages: ['Figure 1: Architecture diagram for method A.\nTable 1: Accuracy on dataset X.'] };
  const docB = { paper: { id: 'b', title: 'Paper B' }, version: { id: 'vb' }, pages: ['Figure 1: Pipeline diagram for method B.'] };
  const single = paperSourcesFor([docA]);
  assert.deepEqual(single.map(item => item.id), ['figure-1-1', 'table-1-1']);
  const multi = paperSourcesFor([docA, docB]);
  assert.deepEqual(multi.map(item => item.id), ['p1-figure-1-1', 'p1-table-1-1', 'p2-figure-1-1']);
  assert.equal(multi[2].paperId, 'b');
  assert.equal(multi[2].paperTitle, 'Paper B');
});

test('skim enforces figures-only without tables, and followups support cross-figure comparison', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'papermaster-fig-test-'));
  const library = await openLibrary(dir);
  try {
    const pdfBytes = pdf('Adaptive Routing for Vision Models', [
      'Adaptive Routing for Vision Models',
      'We propose an adaptive routing mechanism that reduces compute while maintaining accuracy across benchmarks.',
      'Figure 1: Architecture overview of the adaptive routing layer and token gate.',
      'Table 1: Top-1 accuracy and FLOPs comparison against baseline backbones.',
      'As shown in Figure 1, the token gate selects active paths. Table 1 confirms a 2.1 point gain at lower cost.',
    ].join('\n'));
    const paper = await importPaper(library, { bytes: pdfBytes, sourceName: 'routing.pdf' });
    const connection = library.put('connections', { id: randomUUID(), provider: 'openai', label: 'Mock', model: 'mock-1', base: 'https://example.invalid', credential: 'vault' });

    const seenPrompts = [];
    const models = {
      resolveEffort: async () => undefined,
      generate: async (_conn, prompt) => {
        seenPrompts.push(prompt);
        if (prompt.includes('PaperMaster 阅读追问') || prompt.includes('PaperMaster reading follow-up')) {
          return {
            model: 'mock-1',
            text: JSON.stringify({
              answer: '对比 Figure 1 与 Table 1，门控路由在降低计算量的同时提升了准确率。',
              evidence: [{ kind: 'paper', page: 1, quote: 'Table 1 confirms a 2.1 point gain at lower cost.' }],
            }),
          };
        }
        return {
          model: 'mock-1',
          text: JSON.stringify({
            summary: '本文通过动态路由降低视觉模型计算量。',
            takeaways: ['动态门控按输入选择路径'],
            markdown: '### 核心架构\n\n如图 1 所示，门控模块动态筛选活跃分支。\n\n[[SOURCE:figure-1-1]]\n\n[[SOURCE:table-1-1]]\n\n表 1 汇总了主结果。',
            figureNotes: [
              { sourceId: 'figure-1-1', summary: '展示了动态路由门控的输入输出路径，呼应本段架构说明。', keyPoints: ['关注门控权重流向'] },
              { sourceId: 'table-1-1', summary: '不该出现在泛读里的表格说明。' },
            ],
          }),
        };
      },
    };

    const reading = createReadingService(library, models);
    const followups = followupService(library, models);
    const started = await reading.start({ mode: 'skim', papers: [{ id: paper.id }], connectionId: connection.id });
    for (let i = 0; i < 40; i += 1) {
      const current = reading.get(started.id);
      if (current.status === 'completed' || current.status === 'failed') break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const done = reading.get(started.id);
    assert.equal(done.status, 'completed');
    assert.equal(done.paperSources.length, 2, 'job stores full catalog of figures and tables for followups');
    // Skim prompt must offer only figures, not tables
    assert.match(seenPrompts[0], /figure-1-1/);
    assert.doesNotMatch(seenPrompts[0], /table-1-1/);
    // Skim section must strip table marker and table figureNote
    assert.equal(done.sections[0].figureNotes.length, 1);
    assert.equal(done.sections[0].figureNotes[0].sourceId, 'figure-1-1');
    assert.match(done.sections[0].markdown, /\[\[SOURCE:figure-1-1\]\]/);
    assert.doesNotMatch(done.sections[0].markdown, /\[\[SOURCE:table-1-1\]\]/);

    // Turn 1: single figure follow-up, Turn 2: add table-1-1 for cross-figure comparison
    const threadId = randomUUID();
    const turn1 = await followups.ask(done, {
      threadId, turnId: randomUUID(), question: '解释图 1 的门控逻辑',
      position: { section: 'skim', sourceIds: ['figure-1-1'] }, connectionId: connection.id,
    });
    assert.deepEqual(turn1.turns[0].position.sourceIds, ['figure-1-1']);

    const turn2 = await followups.ask(done, {
      threadId, turnId: randomUUID(), question: '对比图 1 和表 1 的对应关系',
      sourceIds: ['figure-1-1', 'table-1-1'], connectionId: connection.id,
    });
    assert.deepEqual(turn2.turns[1].position.sourceIds, ['figure-1-1', 'table-1-1']);
    const crossPrompt = seenPrompts.at(-1);
    assert.match(crossPrompt, /跨图表对比追问|cross-figure comparison/);
    assert.match(crossPrompt, /figure-1-1/);
    assert.match(crossPrompt, /table-1-1/);

    const savedNote = followups.note(done, threadId, { turnId: turn2.turns[1].id, text: turn2.turns[1].answer });
    assert.match(savedNote, /Figure 1 \/ Table 1/);
    await reading.close();
  } finally {
    library.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('sourceCropBounds trims left prose column for indented figures and sourcesIn preserves multi-line captions', () => {
  const pageText = [
    'Figure 1: Comparison of Med-Agent paradigms: single-agent to static',
    'workflows to dynamic collaboration. (a) Motivation: Single-agent',
    'models struggle with domain specialization.',
    '',
    '1 Introduction',
    'More body text here.',
  ].join('\n');
  const extracted = sourcesIn([pageText]);
  assert.equal(extracted.length, 1);
  assert.match(extracted[0].caption, /single-agent to static workflows to dynamic collaboration/);
  assert.match(extracted[0].caption, /struggle with domain specialization/);
  assert.doesNotMatch(extracted[0].caption, /Introduction/);

  // Reproduce wrapped right-side figure where left 0..200pt is prose and Figure 1 starts at x=226 (37% of 612pt)
  const dimensions = { width: 612, height: 792 };
  const lines = [
    { top: 140, pieces: [{ x: 54, width: 150, text: 'Specifically, first, for the first' }], text: 'Specifically, first, for the first' },
    { top: 156, pieces: [{ x: 54, width: 150, text: 'GP, i.e., triage doctor, we utilize' }], text: 'GP, i.e., triage doctor, we utilize' },
    { top: 172, pieces: [{ x: 54, width: 150, text: 'the image modality information' }, { x: 250, width: 80, text: 'Single Agent' }], text: 'the image modality information Single Agent' },
    { top: 320, pieces: [{ x: 54, width: 150, text: 'play the role of the specialist' }, { x: 226, width: 320, text: 'Figure 1: Comparison of Med-Agent paradigms: single-agent' }], text: 'play the role of the specialist Figure 1: Comparison of Med-Agent paradigms: single-agent' },
    { top: 334, pieces: [{ x: 54, width: 150, text: 'doctors and generate initial' }, { x: 226, width: 310, text: 'workflows to dynamic collaboration. (a) Motivation.' }], text: 'doctors and generate initial workflows to dynamic collaboration. (a) Motivation.' },
  ];
  const bounds = sourceCropBounds(lines, dimensions, extracted[0], extracted);
  assert.ok(bounds.left >= 204 && bounds.left <= 226, `expected left prose column trimmed (left ~215), got ${bounds.left}`);
  assert.ok(bounds.bottom >= 348, `expected multi-line caption fully included, got ${bounds.bottom}`);
});

test('POST /api/jobs/:id/figure-note saves figure excerpt and observation idempotently to main note', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'papermaster-fignote-'));
  const app = await createApp({ directory: dir, port: 0 });
  t.after(async () => { await app.close(); await rm(dir, { recursive: true, force: true, maxRetries: 3 }); });

  const sessionRes = await fetch(app.url + '/api/session');
  const { token } = await sessionRes.json();
  const headers = { 'x-papermaster-session': token, 'content-type': 'application/json' };

  const pdfBytes = pdf('MedAgent Study', [
    'MedAgent Study',
    'We evaluate dynamic collaboration across multi-modal medical benchmarks with strong gains.',
    'Figure 1: Overview of triage doctor routing and specialist collaboration across modalities.',
  ].join('\n'));
  const imp = await fetch(app.url + '/api/papers?name=medagent.pdf', {
    method: 'POST', headers: { 'x-papermaster-session': token, 'content-type': 'application/pdf' }, body: pdfBytes,
  });
  assert.equal(imp.status, 201);
  const paper = await imp.json();

  const lib = await openLibrary(dir);
  const jobId = randomUUID();
  lib.put('jobs', {
    id: jobId, mode: 'skim', status: 'completed', created: new Date().toISOString(), updated: new Date().toISOString(),
    connectionId: randomUUID(), references: [{ id: paper.id, versionId: paper.versionId }], focus: '',
    paperSources: [{ id: 'figure-1-1', rawId: 'figure-1-1', type: 'figure', number: 1, page: 1,
      caption: 'Overview of triage doctor routing and specialist collaboration across modalities.',
      paperId: paper.id, versionId: paper.versionId, paperTitle: paper.title, paperIndex: 1 }],
    sections: [{ key: 'skim', title: '论文全貌', markdown: '概览正文。\n\n[[SOURCE:figure-1-1]]' }],
  });
  lib.close();

  const saveId = randomUUID();
  const body = JSON.stringify({
    sourceId: 'figure-1-1', section: 'skim', saveId,
    text: '左侧展示动态协同范式，右侧展示多基准雷达图表现。',
    observation: '可以借鉴分诊门控思路。', kind: 'idea',
  });
  const first = await fetch(app.url + `/api/jobs/${jobId}/figure-note`, { method: 'POST', headers, body });
  assert.equal(first.status, 200);
  const note1 = await first.json();
  assert.match(note1.markdown, /### 图表笔记 · Figure 1 \(p\.1\)/);
  assert.match(note1.markdown, /左侧展示动态协同范式/);
  assert.match(note1.markdown, /\*\*迁移设想\*\*/);
  assert.match(note1.markdown, /可以借鉴分诊门控思路/);

  // Idempotent on same saveId
  const second = await fetch(app.url + `/api/jobs/${jobId}/figure-note`, { method: 'POST', headers, body });
  assert.equal(second.status, 200);
  const note2 = await second.json();
  assert.equal(note2.markdown, note1.markdown);
});

test('figure cache lives outside papers/, prunes old crop versions and enforces LRU size budget, and renders high-DPI pages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'papermaster-cache-'));
  try {
    const library = { directory: dir, files: join(dir, 'papers') };
    const assetPath = sourceAsset(library, { id: 'p1' }, { id: 'v1' }, { id: 'figure-1-1' });
    assert.ok(assetPath.startsWith(figureCacheDir(library)), 'cache should live in dedicated cache/figures directory');
    assert.ok(!assetPath.includes(join(dir, 'papers')), 'cache must stay outside papers/ so backups stay clean');

    const cacheDir = figureCacheDir(library);
    await mkdir(cacheDir, { recursive: true });
    // Legacy version file should always be removed
    await writeFile(join(cacheDir, 'p1-v1.crop-v4-figure-1-1.png'), Buffer.alloc(100));
    // Three current-version files (1000 bytes each) with staggered mtime
    const oldest = join(cacheDir, 'p1-v1.crop-v7-figure-1-1.png');
    const middle = join(cacheDir, 'p1-v1.crop-v7-figure-2-2.png');
    const newest = join(cacheDir, 'p1-v1.page-v1-1.png');
    await writeFile(oldest, Buffer.alloc(1000));
    await writeFile(middle, Buffer.alloc(1000));
    await writeFile(newest, Buffer.alloc(1000));
    await utimes(oldest, new Date(1000), new Date(1000));
    await utimes(middle, new Date(2000), new Date(2000));
    await utimes(newest, new Date(3000), new Date(3000));

    await pruneFigureCache(cacheDir, 2500);
    const remaining = await readdir(cacheDir);
    assert.ok(!remaining.includes('p1-v1.crop-v4-figure-1-1.png'), 'legacy crop version pruned');
    assert.ok(!remaining.includes('p1-v1.crop-v7-figure-1-1.png'), 'oldest LRU entry evicted');
    assert.ok(remaining.includes('p1-v1.page-v1-1.png'), 'newest entry preserved');

    // Verify high-DPI full PDF page rendering (PNG IHDR width/height bytes 16..24)
    const png = await renderPdfPage(pdf('HiDPI Check', 'Figure 1: Crisp vector diagram.'), 1, AbortSignal.timeout(15_000));
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.ok(height >= 2400 && width >= 1800, `expected high-DPI PNG (~2142x2772), got ${width}x${height}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cliModels stages scoped read-only figure images for antigravity and rejects images for claude-code', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pm-cli-img-'));
  try {
    const imgPath = join(dir, 'sample-figure.png');
    await writeFile(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    let capturedSettings;
    let capturedPrompt;
    let stagedExists = false;
    const cli = cliModels((_binary, args, options) => {
      const settingsPath = args[args.indexOf('--settings') + 1];
      return spawn(process.execPath, ['--input-type=module', '--eval', `
        import { readFile, stat } from 'node:fs/promises';
        import { join } from 'node:path';
        let raw = '';
        for await (const chunk of process.stdin) raw += chunk;
        const msg = JSON.parse(raw).message.content;
        const settings = JSON.parse(await readFile(process.argv[1], 'utf8'));
        const imgStat = await stat(join(process.cwd(), 'images', 'image-1.png')).catch(() => null);
        console.log(JSON.stringify({ event: 'init', init: { permission_mode: settings.toolPermission } }));
        console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'pre-tool chatter' } }));
        console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'read_file' } }));
        const payload = JSON.stringify({ ok: Boolean(imgStat?.isFile()), settings, hasReadHint: msg.includes('read_file') });
        console.log(JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: payload } }));
        console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: payload } }));
      `, '--', settingsPath], options);
    });

    const result = await cli.generate('antigravity', {
      model: 'gemini-4-carbon-low',
      prompt: 'Inspect Figure 1.',
      signal: AbortSignal.timeout(15_000),
      images: [imgPath],
    });
    const parsed = JSON.parse(result.text);
    stagedExists = parsed.ok;
    capturedSettings = parsed.settings;
    capturedPrompt = parsed.hasReadHint;

    assert.equal(stagedExists, true);
    assert.equal(capturedPrompt, true);
    assert.equal(capturedSettings.toolPermission, 'request-review');
    assert.equal(capturedSettings.allowNonWorkspaceAccess, false);
    assert.equal(capturedSettings.permissions.allow.length, 1);
    assert.match(capturedSettings.permissions.allow[0], /^read_file\(\/.*\/images\)$/);
    assert.ok(!capturedSettings.permissions.allow[0].includes(':'), 'Windows drive letter stripped for agy permission rule');
    for (const denied of ['command(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)']) {
      assert.ok(capturedSettings.permissions.deny.includes(denied), `must deny ${denied}`);
    }
    assert.ok(capturedSettings.permissions.deny.some(rule => /^read_file\(\/.*reading-settings\.json\)$/.test(rule)));

    await assert.rejects(
      cli.generate('claude-code', {
        model: 'sonnet',
        prompt: 'Inspect Figure 1.',
        signal: AbortSignal.timeout(15_000),
        images: [imgPath],
      }),
      error => error instanceof AppError && error.code === 'model_image_input',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('figure follow-ups attach cropped PNG images even when sendImages is false and fall back cleanly on model_image_input', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pm-followup-img-'));
  let library;
  try {
    library = await openLibrary(dir);
    const bytes = pdf('Visual Followup Paper', [
      'Visual Followup Paper: Multi-Agent Clinical Reasoning Framework',
      'Abstract: We compare Single Agent, static Multi-Agent workflows, and our dynamic reinforcement-learning collaboration framework across five multimodal medical benchmarks.',
      'Figure 1: Paradigm comparison showing Single Agent, Multi-Agent, and Ours with performance radar chart.',
    ].join('\n'));
    const paper = await importPaper(library, { name: 'visual.pdf', bytes });
    const version = paper.versions[0];
    const agyConn = library.put('connections', {
      id: randomUUID(), provider: 'antigravity', label: 'AGY', model: 'gemini-4-hydrogen-high',
    });
    const apiConn = library.put('connections', {
      id: randomUUID(), provider: 'compatible', label: 'TextOnlyAPI', model: 'text-only', base: 'http://127.0.0.1:9',
    });
    const job = library.put('jobs', {
      id: randomUUID(),
      mode: 'deep',
      status: 'completed',
      connectionId: agyConn.id,
      references: [{ id: paper.id, versionId: version.id }],
      paperSources: [{ id: 'figure-1-1', type: 'figure', number: 1, page: 1, caption: 'Paradigm comparison showing Single Agent, Multi-Agent, and Ours.' }],
      interaction: { sendImages: false, components: {} },
      sections: [{ key: 'overview', title: '论文速览', markdown: 'Overview paragraph.', figureNotes: [] }],
    });

    const calls = [];
    const models = {
      resolveEffort: async () => undefined,
      generate: async (connection, prompt, options) => {
        calls.push({ provider: connection.provider, prompt, images: options.images || [] });
        if (connection.provider === 'compatible' && options.images?.length) {
          throw new AppError('连接未接受图片输入。', 422, 'model_image_input');
        }
        return { text: JSON.stringify({ answer: 'Saw Figure 1.', evidence: [] }), model: connection.model };
      },
    };
    const followups = followupService(library, models);

    // 1. Antigravity CLI follow-up attaches cropped Figure 1 even though job.interaction.sendImages is false
    const agyThread = await followups.ask(job, {
      threadId: randomUUID(),
      turnId: randomUUID(),
      connectionId: agyConn.id,
      question: '图 1 中的对勾和叉号分别代表什么？',
      position: { section: 'overview', text: '', sourceIds: ['figure-1-1'] },
    });
    assert.equal(agyThread.turns[0].status, 'completed');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].provider, 'antigravity');
    assert.equal(calls[0].images.length, 1);
    assert.match(calls[0].images[0], /crop-v7-figure-1-1\.png$/);
    assert.match(calls[0].prompt, /read_file/);
    assert.match(calls[0].prompt, /Figure 1 \(p\.1\)/);

    // 2. Text-only API retries cleanly without images and without claiming images are attached
    const apiThread = await followups.ask(job, {
      threadId: randomUUID(),
      turnId: randomUUID(),
      connectionId: apiConn.id,
      question: '解释图 1 的对比逻辑。',
      position: { section: 'overview', text: '', sourceIds: ['figure-1-1'] },
    });
    assert.equal(apiThread.turns[0].status, 'completed');
    assert.equal(calls.length, 3);
    assert.equal(calls[1].images.length, 1);
    assert.equal(calls[2].images.length, 0);
    assert.ok(!calls[2].prompt.includes('已按顺序随附以下原图/原表裁图'));
  } finally {
    library?.close?.();
    await rm(dir, { recursive: true, force: true });
  }
});

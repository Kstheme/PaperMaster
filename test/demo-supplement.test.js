import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLibrary } from '../server/library.js';
import { createApp } from '../server/http.js';
import { geometryFixture } from './fixtures/geometry.mjs';
import { solveDemo } from '../server/interaction-math.js';
import { AppError } from '../server/errors.js';

test('only the requested historical demo is supplemented; failure, retry and reopen preserve the lesson', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-demo-'));
  const { paper, proposal, context } = geometryFixture('area');
  paper.id = randomUUID();
  const version = paper.versions[0];
  version.id = paper.versionId = randomUUID();
  version.pages = 4;
  const repo = paper.repos[0];
  repo.id = randomUUID();
  const connectionId = randomUUID();
  const references = [{ id: paper.id, versionId: version.id }];
  const sample = [{ title: 'First side', input: 'width', operation: 'measure', output: '2' },
    { title: 'Second side', input: 'height', operation: 'measure', output: '3' }];
  const job = { id: randomUUID(), mode: 'guided', status: 'completed', references, repoId: repo.id, connectionId,
    focus: '', updated: new Date().toISOString(), exercise: { old: { skipped: true } }, sections: [
      { key: 'overview', title: 'Complete mapping', markdown: 'Original complete explanation', simulation: 'softmax' },
      { key: 'mechanism', title: 'Area example', markdown: 'Original area explanation', sample,
        repository: { key: 'repoData', title: 'Sibling repository demo', markdown: 'Another selected target', searched: [], evidence: [] } },
      { key: 'questions', questions: [{ id: 'old' }, { id: 'current', prompt: 'Explain area.', objective: 'Explain the product.' }] },
    ] };
  const attempt = { id: randomUUID(), parentId: job.id, mode: 'feedback', references, status: 'completed', question: { id: 'current' },
    answer: 'Previous explanation', sections: [{ markdown: 'Previous feedback', passed: false }] };
  const library = await openLibrary(directory);
  library.put('connections', { id: connectionId, name: 'Controlled model', provider: 'codex', model: 'fixture' });
  library.put('papers', paper);
  library.put('jobs', job);
  library.put('jobs', attempt);
  const figures = { ...job, id: randomUUID(), formatVersion: 4, mode: 'deep',
    interaction: { components: { formula: { status: 'ready', data: { title: 'Historical formula', explanation: 'Original formula prose' } },
      formula2: { status: 'ready', data: proposal.geometry } } } };
  const stale = { kind: 'code', repo: repo.url, commit: 'a'.repeat(40), file: 'stale.js', from: 1, to: 2 };
  const pinned = { ...stale, commit: repo.commit, file: 'current.js' };
  const block = figures.sections[1].repository;
  block.evidence = [stale, pinned];
  block.graph = { nodes: [{ title: 'Block step', evidence: [stale, { ...pinned, from: 2 }] }] };
  figures.sections[1].evidence = [stale, { ...pinned, to: 4 }];
  figures.interaction.components.graph = { status: 'ready', data: { nodes: [{ title: 'Graph step', evidence: [stale, { ...pinned, to: 5 }] }] } };
  library.put('jobs', figures);
  const missingFigure = { ...figures, id: randomUUID(), interaction: { components: { formula2: figures.interaction.components.formula2 } } };
  library.put('jobs', missingFigure);
  await mkdir(join(library.files, paper.id));
  await writeFile(library.path(paper.id, version.id + '.json'), JSON.stringify(['', '', '', context.pages[0].text + ' Multiply the side lengths.']));
  await writeFile(library.path(paper.id, 'note.md'), 'Original main note');
  library.close();

  const prompts = [];
  const secondQuote = 'Multiply the side lengths.';
  const codex = { async generate({ prompt }) {
    prompts.push(prompt);
    if (prompts.length === 1) throw new AppError('Controlled failure', 502);
    const data = prompt.includes('Sibling repository demo')
      ? { ...proposal, geometry: { ...proposal.geometry, latex: 'unsubstantiated' } } : proposal;
    return { model: 'fixture', text: JSON.stringify({ ...data, steps: [...data.steps,
      { title: 'Check', operation: 'Check the area.', evidence: [{ kind: 'paper', page: 4, quote: secondQuote }] }] }) };
  } };
  let app, token;
  async function start() {
    app = await createApp({ directory, codex });
    token = (await (await fetch(app.url + '/api/session')).json()).token;
  }
  t.after(async () => {
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  await start();
  const call = (path, post = false) => fetch(app.url + '/api/' + path, {
    method: post ? 'POST' : 'GET', headers: { 'X-PaperMaster-Session': token, 'Content-Type': 'application/json' },
    ...(post && { body: '{}' }),
  });
  const path = 'jobs/' + job.id;
  const demo = path + '/demo-supplement/';
  const get = async path => (await call(path)).json();
  const before = await get(path);
  const exercise = await get(path + '/exercise');
  assert.equal((await call(demo + 'overview/chapter', true)).status, 409);
  assert.equal((await call(demo + 'questions/repository', true)).status, 404);
  assert.equal(prompts.length, 0);
  assert.equal((await call(demo + 'mechanism/chapter', true)).status, 502);
  assert.deepEqual(await get(path), before);
  const [first, second] = await Promise.all([call(demo + 'mechanism/chapter', true), call(demo + 'mechanism/chapter', true)]);
  assert.equal(first.status, 200);
  const saved = await first.json();
  assert.deepEqual(await second.json(), saved);
  assert.equal(prompts.length, 2);
  assert.equal(prompts[0], prompts[1]);
  assert.doesNotMatch(prompts[0], /Sibling repository demo|Another selected target|Original complete explanation|Previous explanation/);
  assert.equal(solveDemo(saved.graph.geometry, { w: 4, h: 7 }).surface, 28);
  assert.equal(saved.graph.nodes[0].formula, 'A = w h');
  assert.deepEqual(saved.graph.nodes[0].evidence.map(item => item.kind), ['paper']);
  assert.equal(saved.graph.nodes[0].evidence[0].versionId, version.id);
  assert.equal(saved.graph.nodes[0].snippet, undefined);
  assert.match(prompts[0], /angleInput/);
  await app.close();
  await start();
  const { demoSupplements, ...reopened } = await get(path);
  assert.deepEqual(demoSupplements, { 'mechanism/chapter': saved });
  assert.deepEqual(reopened, before);
  const sibling = await (await call(demo + 'mechanism/repository', true)).json();
  assert.equal(sibling.graph.geometry, undefined);
  assert.equal(sibling.graph.nodes[0].formula, 'A = w h');
  assert.match(prompts.at(-1), /Sibling repository demo/);
  assert.doesNotMatch(prompts.at(-1), /Original area explanation|Previous explanation/);
  assert.deepEqual((await get(path)).demoSupplements['mechanism/chapter'], saved);
  const figurePath = 'jobs/' + figures.id + '/demo-supplement/mechanism/';
  assert.equal((await call(figurePath + 'formula2', true)).status, 409);
  assert.equal((await call(figurePath + 'formula', true)).status, 200);
  assert.match(prompts.at(-1), /Original formula prose/);
  assert.doesNotMatch(prompts.at(-1), /Original area explanation|Previous explanation/);
  const markdown = (await get('jobs/' + figures.id + '/note')).markdown;
  assert.doesNotMatch(markdown, /stale\.js/);
  for (const range of ['#L1-L2', '#L2', '#L1-L4', '#L1-L5']) assert.ok(markdown.includes('current.js' + range + '>'), range);
  assert.ok(markdown.includes('&pdf=' + version.id + '&page=4'));
  const chapterExport = (await get(path + '/note')).markdown;
  assert.ok(chapterExport.includes('&pdf=' + version.id + '&page=4'));
  assert.ok(chapterExport.includes(secondQuote));
  assert.ok(chapterExport.includes('A = w h'));
  assert.deepEqual((await get('jobs/' + figures.id)).interaction, figures.interaction);
  const missingPath = 'jobs/' + missingFigure.id;
  const missingBefore = await get(missingPath);
  const callsBefore = prompts.length;
  const target = missingPath + '/demo-supplement/mechanism/formula';
  assert.equal((await call(target, true)).status, 200);
  assert.equal((await call(target, true)).status, 200);
  const { demoSupplements: added, ...original } = await get(missingPath);
  assert.deepEqual(original, missingBefore);
  assert.deepEqual(Object.keys(added), ['mechanism/formula']);
  assert.equal(prompts.length, callsBefore + 1);
  assert.deepEqual(await get(path + '/exercise'), exercise);
  assert.equal((await get('papers/' + paper.id + '/note')).markdown, 'Original main note');
  const append = section => fetch(app.url + '/api/papers/' + paper.id + '/append', { method: 'POST',
    headers: { 'X-PaperMaster-Session': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ jobId: job.id, section }) }).then(response => response.json());
  assert.ok(!(await append('overview')).markdown.includes(secondQuote));
  assert.ok((await append('mechanism')).markdown.includes(secondQuote));
});

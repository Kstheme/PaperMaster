import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createApp } from '../server/http.js';
import { importPaperVersion } from '../server/import.js';
import { openLibrary } from '../server/library.js';
import { figureRecord } from '../server/reading-figures.js';
import { createReadingService } from '../server/reading.js';
import { pdf } from './fixtures/pdf.js';

test('Deep read streams during repository discovery and keeps its opening through cancelled, interrupted and timed-out planning', { timeout: 15_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-reading-setup-'));
  const advertised = 'https://github.com/example/gain';
  const repoRequested = Promise.withResolvers();
  const releaseRepo = Promise.withResolvers();
  const upstream = createServer(async (_request, response) => {
    repoRequested.resolve();
    await releaseRepo.promise;
    response.writeHead(404).end();
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  // Only this test process redirects the advertised repository to the fixture.
  const gitTransport = { GIT_CONFIG_COUNT: '1', GIT_ALLOW_PROTOCOL: 'http',
    GIT_CONFIG_KEY_0: `url.http://127.0.0.1:${upstream.address().port}/gain.git.insteadOf`, GIT_CONFIG_VALUE_0: advertised + '.git' };
  for (const [key, value] of Object.entries(gitTransport)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const planners = [];
  const opening = 'The paper asks how input gain affects the output.';
  const codex = {
    models: async () => [{ id: 'fixture', isDefault: true }],
    async generate({ prompt, signal, onDelta }) {
      if (prompt.includes('Plan the hands-on parts')) {
        const pending = Promise.withResolvers();
        planners.push({ ...pending, signal });
        return pending.promise;
      }
      if (prompt.includes('short opening paragraph')) {
        onDelta(JSON.stringify({ markdown: opening }));
        return { text: JSON.stringify({ markdown: opening }) };
      }
      assert.ok(prompt.includes('demonstrations:'));
      return { text: JSON.stringify({ markdown: 'The final chapter explains the measured gain.' }) };
    },
  };
  let app, headers;
  async function start() {
    app = await createApp({ directory, port: 0, codex });
    headers = { 'x-papermaster-session': (await (await fetch(app.url + '/api/session')).json()).token };
  }
  t.after(async () => {
    releaseRepo.resolve();
    await app?.close();
    await new Promise(resolve => upstream.close(resolve));
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  async function request(path, input, status = 200, method = 'POST') {
    const response = await fetch(app.url + '/api/' + path, input === undefined ? { headers } : {
      method, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    assert.equal(response.status, status, await response.clone().text());
    return response.json();
  }
  await start();
  await request('settings/language', { interface: 'en', generation: 'en' }, 200, 'PUT');
  const connection = await request('connections', { provider: 'codex', model: 'fixture' }, 201);
  const upload = await fetch(app.url + '/api/papers?name=gain.pdf', { method: 'POST',
    headers: { ...headers, 'content-type': 'application/pdf' }, body: pdf('Gain', opening +
      '\nThe measurements compare sensor settings over a range of input values.\nOur code is available at ' + advertised) });
  assert.equal(upload.status, 201);
  const paper = await upload.json();
  const job = await request('jobs', { mode: 'deep', papers: [{ id: paper.id }], connectionId: connection.id,
    interactive: true, questionDemos: true }, 202);
  const path = 'jobs/' + job.id;
  const waitFor = async predicate => {
    for (let i = 0; i < 150; i++) {
      const current = await request(path);
      if (predicate(current)) return current;
      await delay(20);
    }
    assert.fail('Expected reading state was not reached');
  };
  const early = await waitFor(job => job.draft?.markdown === opening);
  await repoRequested.promise;
  assert.equal(early.status, 'running');
  assert.equal(early.sections.length, 0);
  assert.equal(early.interaction.relationshipPlan, undefined);
  assert.equal(planners.length, 0);
  releaseRepo.resolve();
  const planning = await waitFor(() => planners.length === 1);
  assert.equal(planning.repositoryError, 'repo_unavailable');
  assert.deepEqual(planning.draft, early.draft);
  const stopped = await request(path + '/stop', {});
  assert.equal(stopped.status, 'cancelled');
  assert.deepEqual(stopped.draft, early.draft);
  assert.ok(planners[0].signal.aborted);
  await request(path + '/resume', {}, 202);
  await waitFor(() => planners.length === 2);
  planners[0].resolve({ text: '{"relationships":[]}' });
  await app.close();
  assert.ok(planners[1].signal.aborted);
  await start();
  const reopened = await request(path);
  assert.equal(reopened.status, 'interrupted');
  assert.deepEqual(reopened.draft, early.draft);
  assert.equal(reopened.interaction.relationshipPlan, undefined);
  await request(path + '/resume', {}, 202);
  await waitFor(() => planners.length === 3);
  planners[2].reject(new DOMException('Provider timed out', 'TimeoutError'));
  const completed = await waitFor(job => job.status === 'completed' || job.status === 'failed');
  assert.equal(completed.status, 'completed');
  assert.equal(completed.sections.length, 6);
  assert.equal(completed.draft, undefined);
  assert.deepEqual(completed.interaction.relationshipPlan, []);
});

test('deep read keeps its chapter prompts and generates each core table once across chapters', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-reading-interaction-'));
  const library = await openLibrary(directory);
  const connectionId = randomUUID();
  library.put('connections', { id: connectionId, provider: 'codex', model: 'fixture' });
  library.put('settings', { id: 'language', interface: 'en', generation: 'en' });
  const chapters = [];
  const components = [];
  const comparison = 'The experiment reports two directly comparable groups under the same conditions.';
  const sources = ['Reported sensor accuracy', 'Reported setting accuracy'];
  const reader = createReadingService(library, {
    resolveEffort: async () => undefined,
    async generate(_connection, prompt, options) {
      if (prompt.includes('Plan the hands-on parts')) return { text: '{"relationships":[]}' };
      const component = /Component: (tableevidence[12])\b/.exec(prompt)?.[1];
      if (component) {
        components.push(component);
        const { layout } = JSON.parse(prompt.split('\n\n').at(-1));
        return { text: JSON.stringify({ title: 'Accuracy', claim: comparison, limitation: 'Same conditions only.',
          columns: [{ id: 'accuracy', label: 'Accuracy' }], rows: ['Alpha 12', 'Beta 24'].map((text, i) => ({
            line: Number(layout.split('\n').find(line => line.includes(text))?.split(':')[0]),
            method: text.split(' ')[0], dataset: 'Sensor study', values: [(i + 1) * 12],
          })) }) };
      }
      chapters.push({ prompt, maxTokens: options.maxTokens });
      const mentioned = prompt.includes('Section: Experiments and evidence limits.') ? sources
        : prompt.includes('Section: Limitations and open questions.') ? sources.slice(0, 1) : [];
      const demonstrations = mentioned.map((quote, i) => ({
        kind: 'table', tableNumber: i + 1, question: 'How do the groups compare?',
        preparation: 'Compare the reported accuracy.', page: 1, quote, afterHeading: 'Results',
      }));
      return { text: JSON.stringify({ markdown: '### Results\n\n' + comparison, demonstrations }) };
    },
  });
  t.after(async () => {
    await reader.close();
    library.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const { paper, versionId } = await importPaperVersion(library, { sourceName: 'sensor.pdf',
    bytes: pdf('Sensor study', [comparison, ...sources.flatMap((caption, i) => [
      `Table ${i + 1}: ${caption}`, 'Alpha 12', 'Beta 24',
    ])].join('\n')) });
  const requests = [];
  for (const demoDepth of ['text', 'core', 'full']) {
    const { id } = await reader.start({ mode: 'deep', demoDepth, connectionId, papers: [{ id: paper.id, versionId }] });
    for (let i = 0; i < 200 && ['queued', 'running'].includes(reader.get(id).status); i++) await delay(20);
    const job = reader.get(id);
    assert.equal(job.status, 'completed', job.error);
    assert.equal(job.sections.length, 6);
    requests.push(chapters.splice(0));
    const status = demoDepth === 'text' ? 'deferred' : 'ready';
    const keys = demoDepth === 'core' ? ['tableevidence1', 'tableevidence2', 'tablelimitations1']
      : ['tableevidence1', 'tableevidence2'];
    assert.deepEqual(Object.keys(job.interaction.components), keys);
    assert.deepEqual(keys.map(key => figureRecord(job, key).status), keys.map(() => status));
    assert.deepEqual(components.splice(0), demoDepth === 'text' ? [] : ['tableevidence1', 'tableevidence2']);
    if (demoDepth === 'core') {
      assert.equal(job.interaction.components.tablelimitations1.reusedTable, 'tableevidence1');
      assert.deepEqual(figureRecord(job, 'tablelimitations1').data, figureRecord(job, 'tableevidence1').data);
    }
  }
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(requests[1], requests[2]);
});

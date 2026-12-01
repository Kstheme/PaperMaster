import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createApp } from '../server/http.js';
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
      assert.ok(prompt.includes('Assigned relationships: []'));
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

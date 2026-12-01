import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { importPaperVersion } from '../server/import.js';
import { openLibrary } from '../server/library.js';
import { createReadingService } from '../server/reading.js';
import { pdf } from './fixtures/pdf.js';

test('PDF-only deep reading pins an advertised GitHub implementation and tolerates missing sources', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-discovery-'));
  const library = await openLibrary(join(directory, 'library'));
  const connectionId = randomUUID();
  library.put('connections', { id: connectionId, provider: 'codex', model: 'fixture' });
  const reader = createReadingService(library, {
    resolveEffort: async () => undefined,
    generate: async (_connection, prompt) => ({
      model: 'fixture',
      text: prompt.includes('Plan the hands-on parts') ? 'Invalid planning JSON' : JSON.stringify({ markdown: 'Paper-only chapter.' }),
    }),
  });
  t.after(async () => {
    await reader.close();
    library.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', windowsHide: true }).trim();
  git('init', '--quiet');
  const content = 'layer { name: "branch" }\n';
  await writeFile(join(directory, 'network.prototxt'), content);
  git('add', 'network.prototxt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture');
  const commit = git('rev-parse', 'HEAD');
  const url = 'https://github.com/example/network';
  // The importer still validates the public URL. Only this test process's Git
  // transport maps the exact fixture URL locally and disables network protocols.
  const transport = { GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'url.' + pathToFileURL(directory).href + '.insteadOf',
    GIT_CONFIG_VALUE_0: url + '.git', GIT_ALLOW_PROTOCOL: 'file' };
  for (const [key, value] of Object.entries(transport)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  async function read(title, statement) {
    const { paper, versionId } = await importPaperVersion(library, {
      title, bytes: pdf(title, statement + '\nWe study a network with a shared input and two independent branches.'),
      sourceName: title + '.pdf',
    });
    const { id } = await reader.start({ mode: 'deep', interactive: true, questionDemos: true,
      connectionId, papers: [{ id: paper.id, versionId }] });
    for (let i = 0; i < 500 && ['queued', 'running'].includes(reader.get(id).status); i++) await delay(20);
    const job = reader.get(id);
    assert.equal(job.status, 'completed', job.error);
    assert.equal(job.sections.length, 6);
    assert.deepEqual(job.interaction.relationshipPlan, []);
    return { job, paper: library.get('papers', paper.id) };
  }
  const success = await read('Advertised', 'Our code is available at ' + url);
  const [repo] = success.paper.repos;
  assert.deepEqual(success.job.discoveredRepository, { id: repo.id, url, commit });
  assert.equal(success.job.repoId, repo.id);
  assert.deepEqual(JSON.parse(await readFile(library.path(success.paper.id, repo.id + '.repo.json'), 'utf8')),
    [{ name: 'network.prototxt', content }]);
  git('rm', '--quiet', 'network.prototxt');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Empty source tree');
  for (const [title, statement, error] of [
    ['Missing', 'We compare against ' + url],
    ['Unapproved', 'Our code is available at https://example.com/network'],
    ['Unavailable', 'Our code is available at https://github.com/example/unavailable', 'repo_unavailable'],
    ['Empty', 'Our code is available at ' + url, 'repo_empty'],
  ]) {
    const result = await read(title, statement);
    assert.equal(result.job.repositoryError, error);
    assert.equal(result.job.repoId, undefined);
    assert.equal(result.job.discoveredRepository, undefined);
    assert.deepEqual(result.paper.repos, []);
  }
  const searchPath = process.env.PATH;
  try {
    process.env.PATH = directory;
    const result = await read('Git missing', 'Our code is available at ' + url);
    assert.equal(result.job.repositoryError, 'git_missing');
    assert.equal(result.job.repoId, undefined);
    assert.deepEqual(result.paper.repos, []);
  } finally { process.env.PATH = searchPath; }
});

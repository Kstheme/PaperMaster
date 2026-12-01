import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLibrary } from '../server/library.js';
import { methodTables } from '../server/method-tables.js';
import { paperRelationships } from '../server/paper-relationships.js';
import { completedDeepReads } from '../server/reading-history.js';

test('method tables and graphs use the same completion history for their respective reading modes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-read-versions-'));
  const library = await openLibrary(directory);
  t.after(async () => {
    library.close();
    await rm(directory, { recursive: true, force: true });
  });
  const paper = library.put('papers', { id: 'paper', title: 'Versioned paper',
    versions: ['v1', 'v2', 'v3', 'unread'].map(id => ({ id, name: id })) });
  const tables = methodTables(library);
  const graph = paperRelationships(library, {}, new AbortController().signal);
  function saveRead(id, mode, versionId, updated, fields = {}) {
    return library.put('jobs', { id, mode, status: 'completed', updated, references: [{ id: paper.id, versionId }],
      sections: [{ key: 'overview', markdown: id }], ...fields });
  }

  saveRead('first-deep', 'deep', 'v1', '2026-01-01');
  const reread = saveRead('second-deep', 'deep', 'v1', '2026-01-02', { completedAt: '2026-01-02' });
  saveRead('legacy-skim', 'skim', 'v2', '2026-01-03'); // Older jobs have no completedAt.
  library.put('jobs', { ...reread, status: 'running', updated: '2026-01-04' }); // Card retry on v1.
  saveRead('removed-version', 'deep', 'removed', '2026-01-10');
  saveRead('feedback', 'feedback', 'unread', '2026-01-10');
  saveRead('comparison', 'compare', 'unread', '2026-01-10', {
    references: [{ id: paper.id, versionId: 'unread' }, { id: 'another', versionId: 'other-version' }],
  });
  const guided = saveRead('guided-plan', 'guided', 'v3', '2026-01-05', {
    guidedVersion: 1, status: 'running', sections: [{ key: 'guided-overview', markdown: 'Saved overview' }],
  });
  assert.equal(tables.allReadSelection()[0].versionId, 'v2');
  const initial = await graph.get(paper.id);
  assert.equal(initial.center.versionId, 'v1');
  assert.deepEqual(initial.versions.map(version => version.versionId), ['v1']);
  assert.deepEqual(completedDeepReads(library).get(paper.id).get('v1').sections, reread.sections);

  // Saving the V1.1 route completes the reading before the first exercise is answered.
  library.put('jobs', { ...guided, status: 'completed', completedAt: '2026-01-06',
    guidedPlan: { modules: [{ id: 'module', questions: [{ id: 'question' }] }] },
    guidedPosition: { moduleId: 'module', questionId: 'question' } });
  const [selection] = tables.allReadSelection();
  assert.equal(selection.versionId, 'v3');
  assert.deepEqual(selection.versions.map(version => version.id), ['v1', 'v2', 'v3', 'unread']);
  assert.equal((await graph.get(paper.id)).center.versionId, 'v1');

  // Equal completion timestamps preserve the library's newest-inserted-first order.
  saveRead('deep-v2', 'deep', 'v2', '2026-01-02');
  const tied = await graph.get(paper.id);
  assert.deepEqual(tied.versions.map(version => version.versionId), ['v2', 'v1']);
  assert.equal(tied.center.versionId, 'v2');
});

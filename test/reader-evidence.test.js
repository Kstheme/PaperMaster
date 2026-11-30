import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { completeExcerpt, graphCodeEvidence, matchesSnapshot, readerEvidenceHref, readerEvidenceMarkdown } from '../server/evidence.js';

test('reader and export resolve saved locators independently of mutable URL hints', () => {
  const paper = { kind: 'paper', paperId: randomUUID(), versionId: randomUUID(), title: 'Ranking',
    version: 'draft.pdf', page: 2, url: 'https://example.org/latest' };
  const pdf = '/?paper=' + paper.paperId + '&pdf=' + paper.versionId + '&page=2';
  assert.equal(readerEvidenceHref(paper), pdf);
  assert.ok(readerEvidenceMarkdown(paper, 'en').includes('page 2](<' + pdf + '>)'));
  assert.equal(readerEvidenceHref({ ...paper, versionId: undefined }), null);
  assert.equal(readerEvidenceHref({ ...paper, page: 0 }), null);

  const repo = { url: 'https://github.com/example/ranking', commit: 'a'.repeat(40) };
  const node = { evidence: [paper], code: { file: 'src/rank v2.py', line: 11 } };
  const [preserved, code] = graphCodeEvidence(node, repo);
  assert.equal(preserved, paper);
  const range = { ...code, to: 14, url: repo.url + '/blob/main/src/rank.py' };
  const href = repo.url + '/blob/' + repo.commit + '/src/rank%20v2.py#L11-L14';
  assert.equal(readerEvidenceHref(range), href);
  assert.ok(matchesSnapshot(range, repo));
  assert.equal(matchesSnapshot(range, { ...repo, commit: 'b'.repeat(40) }), false);
  assert.equal(matchesSnapshot(range, { ...repo, url: repo.url + '-fork' }), false);
  assert.ok(readerEvidenceMarkdown(range).includes(href));
  for (const change of [{ commit: 'main' }, { from: 0 }, { to: 10 }, { file: '../rank.py' }]) {
    assert.equal(readerEvidenceHref({ ...range, ...change }), null);
    assert.equal(readerEvidenceMarkdown({ ...range, ...change }), '');
  }
  assert.deepEqual(graphCodeEvidence({ ...node, code: { file: node.code.file } }, repo), [paper]);
});

test('saved source windows exclude clipped lines and synthetic separators', () => {
  assert.deepEqual(completeExcerpt({ content: 'first\n\n[原文件第 20 行起]\nlast\n' }), { 1: 'first', 20: 'last' });
  assert.deepEqual(completeExcerpt({ content: 'complete\r\n'.padEnd(8000, 'x') }), { 1: 'complete' });
  assert.deepEqual(completeExcerpt({ content: 'x'.repeat(8000) }), {});
});

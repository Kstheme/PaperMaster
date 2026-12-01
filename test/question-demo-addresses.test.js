import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateInteraction } from '../server/interaction.js';
import { numberedDemoPage, readRelationshipPlan, selectQuestionDemos } from '../server/question-demos.js';
import { sourcesIn } from '../server/interaction-source.js';

test('resolve generated source and heading addresses against the imported version and chapter', () => {
  const passage = 'The output is twice the input.';
  const page = 'Introduction\n\n' + passage;
  assert.ok(numberedDemoPage(page, 1).includes('[p1b2] ' + passage));
  const material = { pages: [page], paper: { id: 'paper' }, version: { id: 'version' } };
  const job = { interaction: { components: {} } };
  const section = { key: 'mechanism', markdown: '### Gain\n\nAdjust the input.\n\n### Limits\n\nLimits remain.' };
  const proposal = { kind: 'formula', afterHeading: 'Gain', sourceId: 'p1b2',
    preparation: 'Input and output', question: 'How does the output change?' };
  const record = selectQuestionDemos([proposal], section, material, job).formulamechanism1;
  assert.equal(record.evidence.quote, passage);
  assert.equal(record.evidence.versionId, 'version');
  assert.equal(record.status, 'queued');
  assert.ok(section.markdown.includes('Adjust the input.\n\n[[FIGURE:formulamechanism1]]\n\n### Limits'));
  const missing = selectQuestionDemos([{ ...proposal, sourceId: 'p3b7' }], section, material, job);
  assert.equal(missing.formulamechanism1.status, 'unavailable');
  const ambiguous = { key: 'overview', markdown: '### Gain\n\nFirst.\n\n### Gain\n\nSecond.' };
  assert.deepEqual(selectQuestionDemos([proposal], ambiguous, material, job), {});
});

test('a selected graph page keeps its PDF page number in the model material', async () => {
  const pages = ['Unrelated preface.', 'The input splits into two branches.'];
  const evidence = { kind: 'paper', page: 2, quote: pages[1] };
  const key = 'graphmechanism1';
  const job = { mode: 'deep', interaction: { questionDemos: true, components: {
    [key]: { question: 'Where do the branches split?', evidence },
  } } };
  const models = { async generate(_connection, prompt) {
    assert.equal(JSON.parse(prompt.split('\n\n').at(-1)).material, '[Page 2]\n' + pages[1]);
    return { text: JSON.stringify({ unavailable: 'No further details.' }) };
  } };
  await assert.rejects(generateInteraction({ job, key, models, material: { paper: {}, version: {}, pages } }),
    { code: 'interaction_unavailable' });
});

test('planned dependencies attach only at their teaching heading with the pinned supporting passage', () => {
  const material = { pages: ['An unrelated topic.', 'The output is proportional to current.'],
    paper: { id: 'sensor' }, version: { id: 'revision' } };
  const candidate = { chapter: 'mechanism', sourceId: 'p2b1', kind: 'formula', afterHeading: 'Response',
    question: 'How does changing current affect the output?', preparation: 'Change current and compare voltage.' };
  const relationshipPlan = readRelationshipPlan({ relationships: [candidate, { ...candidate, sourceId: 'p2b2' },
    { ...candidate, chapter: 'unknown' }] }, material, ['overview', 'mechanism']);
  assert.deepEqual(relationshipPlan, [candidate]);
  const job = { interaction: { components: {}, relationshipPlan } };
  const section = { key: 'mechanism', markdown: '### Response\n\nSweep the current.' };
  const card = selectQuestionDemos([], section, material, job).formulamechanism1;
  assert.equal(card.evidence.quote, material.pages[1]);
  assert.equal(card.evidence.versionId, 'revision');
  assert.match(section.markdown, /\[\[FIGURE:formulamechanism1\]\]/);
  assert.deepEqual(selectQuestionDemos([], { key: 'overview', markdown: section.markdown }, material, job), {});
  assert.deepEqual(selectQuestionDemos([], { key: 'mechanism', markdown: '### Another topic' }, material, job), {});
});

test('layout captions without punctuation win over prose references and pin the original table page', () => {
  const pages = [
    'Table 3. We summarize the key observations below.',
    'Table 2   Comparison on held-out benchmarks.\nAlpha 12\nBeta 24\n\n' +
      'Table 3   The metrics for the tool.\nAlpha 18\nBeta 20',
  ];
  const sources = sourcesIn(pages).filter(item => item.type === 'table');
  assert.deepEqual(sources.map(({ number, page }) => [number, page]), [[2, 2], [3, 2]]);
  const material = { pages, paper: { id: 'sensor' }, version: { id: 'revision' } };
  const job = { interaction: { components: {}, demoDepth: 'core' } };
  const section = { key: 'evidence', markdown: '### Compare methods\n\nThe tool affects both methods.' };
  const proposal = {
    kind: 'table', tableNumber: '3', question: 'How do the methods compare?', preparation: 'Compare the reported values.',
    afterHeading: 'Compare methods', page: 1, quote: pages[0],
  };
  const selected = selectQuestionDemos([proposal, { ...proposal, tableNumber: '2' }], section, material, job);
  const card = selected.tableevidence1;
  assert.deepEqual(Object.values(selected).map(item => [item.tableNumber, item.status]), [[3, 'queued'], [2, 'queued']]);
  assert.equal(card.evidence.page, 2);
  assert.equal(card.source.caption, 'The metrics for the tool.');
  const text = selectQuestionDemos([proposal], { ...section }, material,
    { interaction: { components: {}, demoDepth: 'text' } });
  assert.equal(text.tableevidence1.status, 'deferred');
});

test('deep read schedules no interactive work for text and caps automatic core graph and formula demos', () => {
  const quote = 'The output is proportional to current.';
  const material = { pages: [quote], paper: { id: 'sensor' }, version: { id: 'revision' } };
  const selected = (depth, chapter) => selectQuestionDemos(['graph', 'formula', 'formula'].map((kind, index) => ({
    kind, question: 'Question ' + index, preparation: quote, page: 1, quote, afterHeading: 'Response',
  })), { key: chapter, markdown: '### Response\n\n' + quote }, material, { interaction: { components: {}, demoDepth: depth } });
  const statuses = records => Object.values(records).map(record => record.status);
  assert.deepEqual(statuses(selected('text', 'overview')), ['deferred', 'deferred', 'deferred']);
  assert.deepEqual(statuses(selected('core', 'overview')), ['queued', 'deferred', 'deferred']);
  assert.deepEqual(statuses(selected('core', 'mechanism')), ['deferred', 'queued', 'deferred']);
  assert.deepEqual(statuses(selected('full', 'overview')), ['queued', 'queued', 'queued']);
});

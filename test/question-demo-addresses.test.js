import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateInteraction } from '../server/interaction.js';
import { numberedDemoPage, selectQuestionDemos } from '../server/question-demos.js';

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

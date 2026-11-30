import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guidedMaterial, guidedOverview, guidedPrompt, parseGuidedPlan } from '../server/guided-reading.js';

const material = {
  paper: { id: 'ranking', title: 'Ranking at a fixed budget' },
  version: { id: 'ranking-revised', name: 'revision-two.pdf' },
  pages: ['The revised method retains the three highest-scoring candidates.',
    'The revised method recovers nine of the ten targets.'],
};

function promptInput(stage, source) {
  return JSON.parse(guidedPrompt(stage, { source, language: 'en' }).split('\n\n').at(-1));
}

function overviewEvidence(reference, material, source) {
  const output = { problem: 'Which candidates are retained?', gap: null, idea: null, workflow: null, mainEvidence: null,
    references: { problem: [reference], gap: [], idea: [], workflow: [], mainEvidence: [] } };
  return guidedOverview('en').parse(JSON.stringify(output), material, source, { key: 'overview' }).evidence;
}

function routeEvidence(reference, material, source) {
  const output = {
    modules: [{ title: 'Ranking', objective: 'Identify the selection rule.', topics: ['problem'],
      evidence: [reference], passCriteria: 'State the selection rule.',
      questions: [{ prompt: { zh: '如何选择候选项？', en: 'How are candidates selected?' },
        rubric: 'State the rule and budget.', answerLanguage: 'any' }] }],
    missing: ['idea', 'workflow', 'mechanism', 'evidence', 'limitations', 'research'].map(topic => ({
      topic, reason: 'Outside the supplied material.',
    })),
  };
  return parseGuidedPlan(JSON.stringify(output), material, source).modules[0].evidence;
}

test('every passage offered as a citation can be saved, including on pages with short footers', () => {
  const pageText = 'Ranking evidence '.repeat(20).slice(0, 319).trimEnd() + ' 1';
  const withFooters = { ...material, pages: [pageText, 'iii'] };
  const source = guidedMaterial(withFooters);
  const input = promptInput('overview', source);
  assert.ok(input.pages.find(page => page.page === 1)?.passages.length > 0);
  for (const { page, passages } of input.pages) {
    for (const passage of passages) {
      const reference = { kind: 'paper', page, passage: passage.id };
      const [saved] = overviewEvidence(reference, withFooters, source);
      assert.equal(saved.quote, passage.text);
      assert.ok(withFooters.pages[page - 1].includes(saved.quote));
    }
  }
});

for (const [stage, parseEvidence] of [['overview', overviewEvidence], ['guided-plan', routeEvidence]]) {
  test(stage + ' resolves the passage shown to the model to the exact local PDF version and text', () => {
    const source = guidedMaterial(material);
    const input = promptInput(stage, source);
    assert.equal(input.paper.versionId, material.version.id);
    assert.deepEqual(input.pages, [
      { page: 1, passages: [{ id: 'p1.1', text: material.pages[0] }] },
      { page: 2, passages: [{ id: 'p2.1', text: material.pages[1] }] },
    ]);
    const page = input.pages[0];
    const [passage] = page.passages;
    const reference = { kind: 'paper', page: page.page, passage: passage.id };
    const evidence = parseEvidence(reference, material, source);
    assert.equal(evidence.length, 1);
    assert.equal(evidence[0].paperId, material.paper.id);
    assert.equal(evidence[0].versionId, material.version.id);
    assert.equal(evidence[0].page, page.page);
    assert.equal(evidence[0].quote, material.pages[0]);

    for (const invalid of [
      { ...reference, passage: 'p1.999', quote: passage.text },
      { ...reference, page: 2, quote: material.pages[1] },
      { ...reference, kind: 'code', quote: passage.text },
      { ...reference, quote: 'The revised method retains one candidate.' },
    ]) {
      assert.throws(() => parseEvidence(invalid, material, source), { code: 'invalid_model_output' });
    }
  });

  test(stage + ' rejects text present in the full PDF but absent from the supplied excerpt', () => {
    const omitted = 'A final result reserved for the unprovided appendix.';
    const distinct = 'An additional control measures the candidate budget.';
    const filler = 'A documented preliminary result. '.repeat(1300);
    const text = [filler.slice(0, 1600), distinct, filler, filler, omitted].join('\n');
    const longPaper = { ...material, pages: [text, material.pages[1]] };
    const source = guidedMaterial(longPaper);
    const input = promptInput(stage, source);
    assert.equal(input.excerpted, true);
    assert.ok(!JSON.stringify(input.pages).includes(omitted));
    assert.throws(() => parseEvidence({ kind: 'paper', page: 1, quote: omitted }, longPaper, source),
      { code: 'invalid_model_output' });
    const firstPassage = input.pages[0].passages[0];
    assert.ok(!firstPassage.text.includes(distinct));
    const otherPassage = input.pages[0].passages.find(passage => passage.text.includes('control'));
    assert.ok(otherPassage && otherPassage.id !== firstPassage.id);
    assert.throws(() => parseEvidence({ kind: 'paper', page: 1, passage: firstPassage.id, quote: 'control' }, longPaper, source),
      { code: 'invalid_model_output' });
  });
}

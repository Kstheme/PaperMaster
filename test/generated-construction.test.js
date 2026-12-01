import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readChapterDemo } from '../server/chapter-demo.js';
import { guidedMaterial, guidedPrompt, parseGuidedPlan } from '../server/guided-reading.js';
import { generateInteraction } from '../server/interaction.js';
import { calculateDemo } from '../server/interaction-math.js';
import { circumcenter } from './fixtures/circumcenter.mjs';

test('question and guided generation share the executable construction contract through reader hydration', async () => {
  const quote = 'Two perpendicular bisectors meet at a point equidistant from the three vertices.';
  const material = { paper: { id: 'geometry', title: 'Distances' }, version: { id: 'revised' },
    pages: ['Introduction to distances.', quote] };
  const key = 'formulaoverview1';
  const question = 'What stays equal as the triangle changes?';
  const section = { key: 'overview', markdown: quote + '\n\n[[FIGURE:' + key + ']]' };
  const job = { mode: 'deep', generationLanguage: 'en', sections: [section],
    interaction: { questionDemos: true, components: { [key]: { question, chapter: section.key,
      preparation: 'Move a vertex and inspect the distances.', evidence: { kind: 'paper', page: 2, quote } } } } };
  const prompts = [];
  const result = await generateInteraction({ job, material, key, models: {
    async generate(_connection, prompt) {
      prompts.push(prompt);
      assert.equal(JSON.parse(prompt.split('\n\n').at(-1)).chapter, section.markdown);
      assert.ok(prompt.includes(quote) && prompt.includes(question));
      return { text: JSON.stringify(circumcenter) };
    },
  } });
  assert.equal(prompts.length, 1);
  const source = guidedMaterial(material);
  prompts.push(guidedPrompt('guided-plan', { source, language: 'en' }));
  for (const prompt of prompts) {
    for (const term of ['construction:[', 'parents:', 'parallel/perpendicular', 'intersection', 'step ID strings',
      '["minus","u","v"]', 'previously defined ID']) assert.ok(prompt.includes(term), term);
  }
  const guided = parseGuidedPlan(JSON.stringify({ modules: [{ title: 'Geometry', objective: question,
    topics: ['mechanism'], evidence: [{ kind: 'paper', page: 2, passage: 'p2.1' }], passCriteria: quote,
    questions: [{ prompt: { en: question, zh: '移动顶点时哪些距离保持相等？' }, rubric: quote,
      answerLanguage: 'any', simulation: circumcenter }] }],
    missing: ['problem', 'idea', 'workflow', 'evidence', 'limitations', 'research']
      .map(topic => ({ topic, reason: 'Outside this excerpt.' })) }), material, source);
  for (const stored of [result.data, guided.modules[0].questions[0].simulation]) {
    const demo = readChapterDemo(JSON.parse(JSON.stringify(stored)), key => key);
    for (const [cy, distance] of [[3, 3], [4, 3.125]]) {
      const { readings, problem } = calculateDemo(demo, { cy });
      assert.equal(problem, undefined);
      assert.deepEqual([readings.dA, readings.dB, readings.dC], Array(3).fill(distance));
    }
  }
});

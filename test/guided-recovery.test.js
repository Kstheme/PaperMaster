import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/http.js';
import { openLibrary } from '../server/library.js';

test('reopening a guided reading recovers assessable answers, keeps its place and preserves its saved report', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'papermaster-guided-recovery-'));
  let app;
  t.after(async () => {
    await app?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  const paper = { paperId: randomUUID(), versionId: randomUUID(), title: 'Ranking', version: 'v1' };
  const evidence = [{ ...paper, kind: 'paper', page: 1, quote: 'Select the top-scoring candidate.' }];
  const questions = ['any', 'en', 'en', 'any', 'any'].map((answerLanguage, index) => ({
    id: randomUUID(), rubric: 'Explain the ranking.', answerLanguage,
    prompt: { en: 'Explain ranking ' + index, zh: '解释排序 ' + index },
  }));
  const [source, englishOnly, splitPass, noEvidence, deferred] = questions.map(question => question.id);
  const module = { id: randomUUID(), title: 'Ranking', objective: 'Explain selection', passCriteria: 'Justify each choice', evidence, questions };
  const originalAnswer = '候选项按分数排序。';
  const englishAnswer = 'Rank candidates by their scores.';
  function assessment(targetId, excerpt, english, passed = true) {
    return { targetId, evidence, passed, english,
      understanding: { status: excerpt ? 'passed' : 'unverified', excerpts: excerpt ? [excerpt] : [],
        met: excerpt ? ['ranking'] : [], missing: excerpt ? [] : ['ranking'] } };
  }
  function attempt(targetId, answer, assessments, depth = 0) {
    return { id: randomUUID(), targetId, questionId: targetId, depth, status: 'completed', answer,
      result: { markdown: 'Feedback', assessments } };
  }
  const pending = { status: 'pending', feedback: 'Supply an English explanation.', excerpt: null };
  const english = { status: 'passed', feedback: 'Clear.', excerpt: englishAnswer };
  const contentAttempt = attempt(source, originalAnswer, [assessment(source, originalAnswer, null),
    assessment(englishOnly, originalAnswer, pending, false), assessment(splitPass, originalAnswer, pending, false)]);
  const englishAttempt = attempt(splitPass, englishAnswer, [assessment(splitPass, null, english, false)]);
  const repair = { id: randomUUID(), rubric: 'Break the tie', prompt: { en: 'Tie?', zh: '平分呢？' }, evidence };
  const repairAnswer = { ...attempt(repair.id, englishAnswer, [assessment(englishOnly, englishAnswer, english)], 1),
    questionId: noEvidence };
  const brokenParent = attempt(noEvidence, 'An unrelated answer.', []);
  const cyclicSupplement = attempt(noEvidence, 'Here is a different detail.',
    [assessment(noEvidence, brokenParent.answer, null)]);
  brokenParent.supplementsAttemptId = cyclicSupplement.id;
  cyclicSupplement.supplementsAttemptId = brokenParent.id;
  const wrongParent = attempt(noEvidence, 'Additional detail.', [assessment(noEvidence, originalAnswer, null)]);
  wrongParent.supplementsAttemptId = contentAttempt.id;
  const report = { id: randomUUID(), created: '2026-11-29T00:00:00Z', title: 'Earlier report', masteredAll: false,
    markdown: '# Four questions verified\n', intro: 'Four verified', masteredModules: [], groups: [
      { id: 'verified', title: 'Verified', passages: [source, englishOnly, splitPass, noEvidence].map(id => ({ id, markdown: 'Earlier result' })) },
      { id: 'deferred', title: 'Deferred', passages: [{ id: deferred, markdown: 'Deferred' }] },
      { id: 'unverified', title: 'Unverified', passages: [] },
    ] };
  const job = { id: randomUUID(), mode: 'guided', guidedVersion: 1, status: 'completed', sections: [], generationLanguage: 'en',
    references: [{ id: paper.paperId, versionId: paper.versionId }], guidedPlan: { paper, modules: [module], missing: [] },
    guidedPosition: null, guidedReport: report, guidedExercise: {
      attempts: [contentAttempt, englishAttempt, brokenParent, cyclicSupplement, wrongParent, repairAnswer], repairStack: [], questions: {
        [englishOnly]: { verifiedAttemptId: 'missing', englishAttemptId: repairAnswer.id },
        [splitPass]: { understoodAttemptId: 'missing' }, [noEvidence]: { verifiedAttemptId: contentAttempt.id },
        [deferred]: { deferredAt: '2026-11-28T00:00:00Z' },
      },
    } };
  const practising = { ...job, id: randomUUID(), guidedPosition: { moduleId: module.id, questionId: noEvidence },
    guidedExercise: { ...job.guidedExercise, repairStack: [repair] } };
  const sameCount = { ...job, id: randomUUID(), guidedReport: { ...report, groups: [
    { id: 'verified', passages: [{ id: source }, { id: englishOnly }] }, { id: 'deferred', passages: [{ id: deferred }] },
    { id: 'unverified', passages: [{ id: splitPass }, { id: noEvidence }] },
  ] } };
  const firstReport = { ...job, id: randomUUID(), guidedReport: undefined,
    guidedPlan: { ...job.guidedPlan, modules: [{ ...module, questions: [questions[0]] }] } };
  const library = await openLibrary(directory);
  for (const record of [job, practising, sameCount, firstReport]) library.put('jobs', record);
  library.close();
  const options = { directory, remoteFetch: () => assert.fail('Recovery should not call a model') };
  let headers;
  async function open() {
    app = await createApp(options);
    const { token } = await (await fetch(app.url + '/api/session')).json();
    headers = { 'x-papermaster-session': token, 'content-type': 'application/json' };
  }
  async function request(id, action, expected = 200) {
    const url = app.url + '/api/jobs/' + id + (action ? '/guided-exercise' : '');
    const response = await fetch(url, action ? { method: 'POST', headers, body: JSON.stringify(action) } : { headers });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  }
  await open();
  const summary = await request(job.id);
  assert.equal(summary.guidedPosition, null);
  assert.equal(summary.guidedProgress.nextPosition.questionId, englishOnly);
  assert.equal(summary.guidedProgress.verified, 2);
  assert.deepEqual(summary.guidedProgress.englishPending, [englishOnly]);
  assert.equal(summary.guidedProgress.statuses[noEvidence], 'unverified');
  assert.equal(summary.guidedExercise.questions[englishOnly].englishAttemptId, undefined);
  assert.equal(summary.guidedExercise.questions[splitPass].understoodAttemptId, contentAttempt.id);
  assert.equal(summary.guidedExercise.questions[splitPass].englishAttemptId, englishAttempt.id);
  assert.deepEqual(summary.guidedReport, report);
  assert.equal(summary.guidedReportDifference.savedVerified, 4);
  const swapped = await request(sameCount.id);
  assert.equal(swapped.guidedReportDifference.savedVerified, swapped.guidedProgress.verified);
  assert.deepEqual(new Set(swapped.guidedReportDifference.changedQuestionIds), new Set([englishOnly, splitPass]));
  const automatic = await request(firstReport.id);
  assert.ok(automatic.guidedReport.masteredAll);
  assert.equal(automatic.guidedReportDifference, null);
  const duringRepair = await request(practising.id);
  assert.deepEqual(duringRepair.guidedPosition, practising.guidedPosition);
  assert.equal(duringRepair.guidedTurn.targetId, repair.id);
  await request(practising.id, { action: 'resume' }, 409);
  const refreshed = await request(job.id, { action: 'finish' });
  assert.equal(refreshed.guidedReportDifference, null);
  assert.notEqual(refreshed.guidedReport.id, report.id);
  assert.match(refreshed.guidedReport.markdown, /Academic English pending/);
  await app.close();
  await open();
  assert.deepEqual(await request(job.id), refreshed);
  const resumed = await request(job.id, { action: 'resume' });
  assert.equal(resumed.guidedPosition.questionId, englishOnly);
  await request(job.id, { action: 'continue', ...resumed.guidedTurn }, 409);
  const remaining = await request(job.id, { action: 'defer', ...resumed.guidedTurn });
  assert.equal(remaining.guidedPosition.questionId, noEvidence);
  const deferredOnly = await request(job.id, { action: 'defer', ...remaining.guidedTurn });
  assert.equal(deferredOnly.guidedProgress.nextPosition, null);
  assert.equal(deferredOnly.guidedProgress.deferred, 3);
  await request(job.id, { action: 'resume' }, 409);
  const reopened = await request(job.id, { action: 'reopen', questionId: deferred });
  assert.equal(reopened.guidedPosition.questionId, deferred);
});

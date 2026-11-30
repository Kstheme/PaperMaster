import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGuidedExercise } from '../server/guided-exercise.js';
import { guidedProgress, guidedTurn } from '../server/guided-progress.js';

test('roadmap navigation restores saved work, reopens deferred questions and respects the active turn', async () => {
  const answer = 'Compare both groups.';
  const attempt = {
    id: 'attempt-a', questionId: 'question-a', targetId: 'question-a', depth: 0, status: 'completed', answer,
    result: { assessments: [{ targetId: 'question-a', understanding: { status: 'passed', excerpts: [answer] },
      evidence: [{ kind: 'paper', page: 1, quote: 'Compare both groups.' }] }] },
  };
  const guidedPlan = { modules: [
    { id: 'module-1', questions: [{ id: 'question-a', answerLanguage: 'any' }, { id: 'question-b', answerLanguage: 'any' }] },
    { id: 'module-2', questions: [{ id: 'question-c', answerLanguage: 'en' }] },
  ] };
  let job = {
    id: 'guided', guidedVersion: 1, status: 'completed', guidedPlan,
    guidedPosition: { moduleId: 'module-1', questionId: 'question-b' },
    guidedExercise: { attempts: [attempt], questions: { 'question-c': { deferredAt: '2026-11-30' } }, repairStack: [] },
    guidedReport: { id: 'saved' },
  };
  const service = createGuidedExercise({
    library: { all: () => [] }, get: () => job,
    update: (current, fields) => { job = { ...current, ...fields }; return job; },
  });
  const navigate = (questionId, turn = guidedTurn(job)) => service.action(job.id, {
    action: 'navigate', questionId, targetId: turn.targetId, afterAttemptId: turn.afterAttemptId,
  });
  const conflict = { status: 409, code: 'guided_exercise_conflict' };
  const originalTurn = guidedTurn(job);
  await navigate('question-a');
  assert.equal(job.guidedPosition.questionId, 'question-a');
  assert.equal(guidedProgress(guidedPlan, job.guidedExercise).statuses['question-a'], 'verified');
  assert.deepEqual(job.guidedExercise.attempts, [attempt]);
  await assert.rejects(navigate('question-c', originalTurn), conflict);
  await assert.rejects(navigate('question-missing'), conflict);
  assert.equal(job.guidedPosition.questionId, 'question-a');
  await navigate('question-c');
  assert.deepEqual(job.guidedPosition, { moduleId: 'module-2', questionId: 'question-c' });
  assert.equal(job.guidedExercise.questions['question-c'].deferredAt, undefined);
  assert.equal(guidedProgress(guidedPlan, job.guidedExercise).verified, 1);
  await navigate('question-b');
  assert.deepEqual(job.guidedPosition, { moduleId: 'module-1', questionId: 'question-b' });

  // A fresh view of a finished round can choose a question without an active target.
  job = { ...job, guidedPosition: null };
  await navigate('question-b');
  assert.equal(job.guidedPosition.questionId, 'question-b');
  assert.deepEqual(job.guidedReport, { id: 'saved' });

  const repairs = [{ id: 'repair-b' }];
  job = { ...job, guidedExercise: { ...job.guidedExercise, repairStack: repairs } };
  await assert.rejects(navigate('question-a'), conflict);
  assert.equal(guidedTurn(job).targetId, 'repair-b');
  assert.equal(job.guidedExercise.repairStack, repairs);
  const running = { id: 'attempt-b', questionId: 'question-b', targetId: 'question-b', status: 'running' };
  job = { ...job, guidedExercise: { ...job.guidedExercise, repairStack: [], attempts: [attempt, running] } };
  await assert.rejects(navigate('question-a'), conflict);
  assert.equal(job.guidedPosition.questionId, 'question-b');
  assert.deepEqual(job.guidedExercise.attempts, [attempt, running]);
});

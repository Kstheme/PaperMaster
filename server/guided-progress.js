import { randomUUID } from 'node:crypto';
import { AppError } from './errors.js';
import { readerEvidenceMarkdown, markdownText } from './evidence.js';

export const questionPosition = (moduleId, questionId) => ({ moduleId, questionId });
export const maxRepairDepth = 2;

// A supplement is graded together with the earlier reader answers it extends.
export function guidedAnswerFragments(attempt, attempts) {
  if (!attempt.supplementsAttemptId) return [attempt];
  const fragments = [attempt];
  let parentId = attempt.supplementsAttemptId;
  const index = attempts.findIndex(item => item.id === attempt.id);
  // Only earlier entries can be parents; a cycle or a missing link cannot
  // contribute another answer's words when restoring a historical assessment.
  for (let i = index - 1; parentId && i >= 0; i--) {
    const parent = attempts[i];
    if (parent.id !== parentId) continue;
    if (parent.targetId !== attempt.targetId || parent.questionId !== attempt.questionId ||
        parent.depth !== attempt.depth || parent.status !== 'completed' || !parent.answer) return [attempt];
    fragments.push(parent);
    parentId = parent.supplementsAttemptId;
  }
  return parentId ? [attempt] : fragments.reverse();
}

export function guidedAnswerText(attempt, attempts) {
  return guidedAnswerFragments(attempt, attempts).map(item => item.answer).join('\n\n');
}

export function guidedTurn(job) {
  const state = job.guidedExercise;
  const position = job.guidedPosition;
  const module = job.guidedPlan.modules.find(item => item.id === position?.moduleId);
  const question = module?.questions.find(item => item.id === position.questionId);
  const attempts = state?.attempts ?? [];
  const repairs = question ? state?.repairStack ?? [] : [];
  const targetId = repairs.at(-1)?.id ?? question?.id;
  const latest = targetId && attempts.findLast(attempt => attempt.targetId === targetId);
  const previous = attempts.at(-1);
  const independent = !repairs.length && latest && (latest.id === state.questions?.[question.id]?.independentAfterAttemptId ||
    (previous?.depth > 0 && previous.questionId === question.id));
  const assessment = latest?.result?.assessments?.find(item => item.targetId === targetId);
  const observation = assessment?.observation;
  const canExtendEvidence = observation?.status === 'insufficient' ||
    (observation?.status === 'sufficient' && assessment.understanding?.status === 'unverified');
  const nextRepair = latest?.result?.repair;
  return {
    position: question ? position : null, targetId, afterAttemptId: latest?.id ?? null,
    canSupplement: (assessment?.understanding?.status === 'partial' || canExtendEvidence) && !independent,
    canRepair: Boolean(nextRepair && repairs.length < maxRepairDepth && !attempts.some(item => item.targetId === nextRepair.id)),
    canAddPrerequisite: repairs.length === maxRepairDepth && previous?.targetId === targetId && Boolean(previous.result?.example),
  };
}

function assessmentFor(attempts, id, questionId) {
  if (!id) return;
  const attempt = attempts.find(item => item.id === id && item.depth === 0 && item.status === 'completed');
  return attempt?.result?.assessments?.find(item => item.targetId === questionId);
}

export function guidedProgress(plan, state) {
  const questions = {};
  const scope = new Map(plan.modules.flatMap(module => module.questions.map(question => [question.id, question])));
  for (const id of scope.keys()) {
    const record = state?.questions?.[id];
    // These two fields record reader actions. Assessment indexes can always be
    // reconstructed from the completed, validated attempts in the local library.
    if (record?.deferredAt) questions[id] = { deferredAt: record.deferredAt };
    if (record?.independentAfterAttemptId) (questions[id] ??= {}).independentAfterAttemptId = record.independentAfterAttemptId;
  }
  const attempts = state?.attempts ?? [];
  for (const attempt of attempts) {
    if (attempt.depth !== 0 || attempt.status !== 'completed' || !attempt.answer) continue;
    const answer = guidedAnswerText(attempt, attempts);
    for (const assessment of attempt.result?.assessments ?? []) {
      const question = scope.get(assessment.targetId);
      if (!question || !assessment.evidence?.length) continue;
      const record = questions[question.id] ??= {};
      record.latestAssessmentAttemptId = attempt.id;
      const { status, excerpts } = assessment.understanding ?? {};
      if (status === 'passed' && excerpts?.length && excerpts.every(text => text && answer.includes(text))) {
        record.understoodAttemptId ??= attempt.id;
      }
      const english = assessment.english;
      if (english?.status === 'passed' && english.excerpt && answer.includes(english.excerpt)) record.englishAttemptId ??= attempt.id;
      if (assessment.observation?.status !== 'insufficient' && record.understoodAttemptId &&
          (question.answerLanguage !== 'en' || record.englishAttemptId)) {
        record.verifiedAttemptId ??= attempt.id;
        delete record.deferredAt;
      }
    }
  }
  const statuses = {};
  const englishPending = [];
  let nextPosition = null;
  for (const module of plan.modules) {
    for (const question of module.questions) {
      const record = questions[question.id];
      statuses[question.id] = record?.verifiedAttemptId ? 'verified' : record?.deferredAt ? 'deferred' : 'unverified';
      if (statuses[question.id] === 'unverified') nextPosition ??= questionPosition(module.id, question.id);
      if (question.answerLanguage === 'en' && record?.understoodAttemptId && !record.englishAttemptId) englishPending.push(question.id);
    }
  }
  const mastered = plan.modules.filter(module => module.questions.every(({ id }) => statuses[id] === 'verified'));
  const values = Object.values(statuses);
  return {
    questions, statuses, englishPending, nextPosition, masteredModuleIds: mastered.map(({ id }) => id), totalModules: plan.modules.length,
    verified: values.filter(status => status === 'verified').length, total: values.length,
    deferred: values.filter(status => status === 'deferred').length,
    masteredAll: mastered.length > 0 && mastered.length === plan.modules.length,
  };
}

export function guidedReportDifference(report, progress) {
  if (!report) return null;
  const saved = new Map(report.groups.flatMap(group => group.passages.map(passage => [passage.id, { status: group.id, passage }])));
  const ids = new Set([...saved.keys(), ...Object.keys(progress.statuses)]);
  const changedQuestionIds = [...ids].filter(id => {
    const prior = saved.get(id);
    if (!prior || prior.status !== progress.statuses[id]) return true;
    if (prior.status === 'verified') return false;
    const current = progress.questions[id];
    return Boolean(prior.passage.understoodAttemptId) !== Boolean(current?.understoodAttemptId) ||
      Boolean(prior.passage.englishAttemptId) !== Boolean(current?.englishAttemptId);
  });
  if (!changedQuestionIds.length) return null;
  return {
    savedVerified: report.groups.find(group => group.id === 'verified')?.passages.length ?? 0,
    changedQuestionIds,
  };
}

const reportLabels = {
  en: {
    title: 'Guided reading report', completed: 'You mastered this learning scope.', early: 'Ended early. You can resume this reading.',
    verified: 'Verified core questions', deferred: 'Deferred questions', unverified: 'Unverified objectives',
    mastered: 'Mastered modules', criteria: 'Module pass criteria', rubric: 'Question rubric', excerpts: 'Evidence from your answer',
    missing: 'Missing paper material', english: 'Academic English pending.', englishEvidence: 'Academic English evidence', gaps: 'Reasoning to add', none: 'None',
  },
  zh: {
    title: '引导精读学习报告', completed: '已掌握本次学习范围。', early: '已提前结束，可继续本次学习。',
    verified: '已验证核心题', deferred: '暂缓题', unverified: '尚未验证的目标',
    mastered: '已掌握模块', criteria: '模块通过标准', rubric: '题目通过标准', excerpts: '回答证据',
    missing: '缺失的论文材料', english: '学术英语待完成。', englishEvidence: '学术英语回答证据', gaps: '仍需补充的推理', none: '无',
  },
};

function inline(text) {
  return markdownText(text.replace(/\s+/g, ' '));
}

export function createGuidedReport(job, progress) {
  const { guidedPlan: plan, guidedExercise: state } = job;
  const { masteredModuleIds, masteredAll, totalModules, total, verified, deferred, statuses } = progress;
  const language = job.generationLanguage === 'en' ? 'en' : 'zh';
  const labels = reportLabels[language];
  const title = labels.title;
  const intro = [
    inline(plan.paper.title) + ' · ' + inline(plan.paper.version),
    masteredAll ? labels.completed : labels.early,
    labels.mastered + ' ' + masteredModuleIds.length + '/' + totalModules + ' · ' +
      labels.verified + ' ' + verified + '/' + total + ' · ' + labels.deferred + ' ' + deferred,
  ].join('\n\n');
  const groups = ['verified', 'deferred', 'unverified'].map(status => ({
    id: status, title: labels[status], passages: plan.modules.flatMap(module => module.questions.flatMap(question => {
      if (statuses[question.id] !== status) return [];
      const record = progress.questions[question.id];
      const lookup = id => assessmentFor(state?.attempts ?? [], id, question.id);
      const latest = lookup(record?.latestAssessmentAttemptId ?? record?.verifiedAttemptId);
      const contentAssessment = lookup(record?.understoodAttemptId) ??
        (latest?.understanding?.status !== 'passed' || latest?.observation?.status === 'insufficient' ? latest : undefined);
      const understanding = contentAssessment?.understanding;
      const languageAssessment = lookup(record?.englishAttemptId) ?? (latest?.english?.status === 'passed' ? undefined : latest);
      const english = languageAssessment?.english;
      const sources = [...(contentAssessment?.evidence ?? module.evidence), ...(english ? languageAssessment.evidence : [])];
      const evidence = [...new Map(sources.map(source => [JSON.stringify(source), source])).values()];
      const markdown = [
        '#### ' + inline(module.title),
        inline(module.objective),
        question.prompt[language],
        '**' + labels.criteria + '** · ' + inline(module.passCriteria),
        '**' + labels.rubric + '** · ' + inline(question.rubric),
        ...(latest?.observation?.status === 'insufficient' ? [inline(latest.observation.feedback)] : []),
        ...(understanding?.excerpts.length ? [
          '**' + labels.excerpts + '**\n\n' + understanding.excerpts.map(quote => '> ' + inline(quote)).join('\n>\n'),
        ] : []),
        ...(understanding?.missing.length ? [
          '**' + labels.gaps + '**\n\n' + understanding.missing.map(gap => '- ' + inline(gap)).join('\n'),
        ] : []),
        ...(english?.status === 'pending' || progress.englishPending.includes(question.id) ? [labels.english] : []),
        ...(english?.status === 'passed' ? ['**' + labels.englishEvidence + '**\n\n> ' + inline(english.excerpt)] : []),
        evidence.flatMap(item => {
          const link = readerEvidenceMarkdown(item, language);
          return link ? ['- ' + link + ' · “' + inline(item.quote) + '”'] : [];
        }).join('\n'),
      ].join('\n\n');
      return [{ id: question.id, markdown, understoodAttemptId: record?.understoodAttemptId, englishAttemptId: record?.englishAttemptId }];
    })),
  }));
  const mastered = plan.modules.filter(({ id }) => masteredModuleIds.includes(id));
  const materials = plan.missing.length
    ? '## ' + labels.missing + '\n\n' + plan.missing.map(item => '- ' + inline(item.reason)).join('\n') : '';
  const markdown = [
    '# ' + title, intro,
    '## ' + labels.mastered,
    mastered.length ? mastered.map(module => '- ' + inline(module.title)).join('\n') : labels.none,
    ...groups.flatMap(group => ['## ' + group.title, ...group.passages.map(item => item.markdown), ...(!group.passages.length ? [labels.none] : [])]),
    materials,
  ].filter(Boolean).join('\n\n') + '\n';
  return { id: randomUUID(), created: new Date().toISOString(), title, masteredAll, intro,
    masteredTitle: labels.mastered, masteredModules: mastered.map(module => module.title), groups, materials, markdown };
}

export function guidedReportSelection(job, reportId, passageIds) {
  const report = job.guidedReport;
  if (!report || report.id !== reportId) throw new AppError('找不到当前学习报告，请刷新后再试。', 409, 'guided_report_changed');
  const passages = report.groups.flatMap(group => group.passages);
  if (!Array.isArray(passageIds) || !passageIds.length || new Set(passageIds).size !== passageIds.length ||
    !passageIds.every(id => passages.some(passage => passage.id === id))) {
    throw new AppError('请选择学习报告中的段落。');
  }
  const backlink = '/?paper=' + job.references[0].id + '&job=' + job.id + '#guided-report';
  return report.groups.flatMap(group => group.passages.filter(item => passageIds.includes(item.id)).map(item => ({
    id: item.id,
    markdown: ['[' + report.title + '](<' + backlink + '>)', '**' + group.title + '**', item.markdown].join('\n\n'),
  })));
}

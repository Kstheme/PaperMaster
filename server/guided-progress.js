import { randomUUID } from 'node:crypto';
import { AppError } from './errors.js';
import { evidenceMarkdown, markdownText } from './evidence.js';

export const questionPosition = (moduleId, questionId) => ({ moduleId, questionId });

export function nextGuidedPosition(plan, questions) {
  for (const module of plan.modules) {
    const next = module.questions.find(({ id }) => !questions[id]?.verifiedAttemptId && !questions[id]?.deferredAt);
    if (next) return questionPosition(module.id, next.id);
  }
  return null;
}

function assessmentFor(attempts, id, questionId) {
  const attempt = attempts.find(item => item.id === id && item.depth === 0 && item.status === 'completed');
  return attempt?.result?.assessments.find(item => item.targetId === questionId);
}

export function guidedProgress(plan, state) {
  const attempts = state?.attempts ?? [];
  const questions = state?.questions ?? {};
  const statuses = Object.fromEntries(plan.modules.flatMap(module => module.questions.map(({ id }) => {
    const progress = questions[id];
    const verified = assessmentFor(attempts, progress?.verifiedAttemptId, id)?.passed === true;
    return [id, verified ? 'verified' : progress?.deferredAt ? 'deferred' : 'unverified'];
  })));
  const mastered = plan.modules.filter(module => module.questions.every(({ id }) => statuses[id] === 'verified'));
  const values = Object.values(statuses);
  return {
    statuses, masteredModuleIds: mastered.map(({ id }) => id), totalModules: plan.modules.length,
    verified: values.filter(status => status === 'verified').length, total: values.length,
    deferred: values.filter(status => status === 'deferred').length,
    masteredAll: mastered.length > 0 && mastered.length === plan.modules.length,
  };
}

const reportLabels = {
  en: {
    title: 'Guided reading report', completed: 'You mastered this learning scope.', early: 'Ended early. You can resume this reading.',
    verified: 'Verified core questions', deferred: 'Deferred questions', unverified: 'Unverified objectives',
    mastered: 'Mastered modules', criteria: 'Module pass criteria', rubric: 'Question rubric', excerpts: 'Evidence from your answer',
    missing: 'Missing paper material', english: 'Academic English pending.', gaps: 'Reasoning to add', none: 'None',
  },
  zh: {
    title: '引导精读学习报告', completed: '已掌握本次学习范围。', early: '已提前结束，可继续本次学习。',
    verified: '已验证核心题', deferred: '暂缓题', unverified: '尚未验证的目标',
    mastered: '已掌握模块', criteria: '模块通过标准', rubric: '题目通过标准', excerpts: '回答证据',
    missing: '缺失的论文材料', english: '学术英语待完成。', gaps: '仍需补充的推理', none: '无',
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
      const record = state?.questions[question.id];
      const assessment = assessmentFor(state?.attempts ?? [],
        status === 'verified' ? record.verifiedAttemptId : record?.latestAssessmentAttemptId, question.id);
      const evidence = assessment?.evidence ?? module.evidence;
      const markdown = [
        '#### ' + inline(module.title),
        inline(module.objective),
        question.prompt[language],
        '**' + labels.criteria + '** · ' + inline(module.passCriteria),
        '**' + labels.rubric + '** · ' + inline(question.rubric),
        ...(assessment?.understanding.excerpts.length ? [
          '**' + labels.excerpts + '**\n\n' + assessment.understanding.excerpts.map(quote => '> ' + inline(quote)).join('\n>\n'),
        ] : []),
        ...(assessment?.understanding.missing.length ? [
          '**' + labels.gaps + '**\n\n' + assessment.understanding.missing.map(gap => '- ' + inline(gap)).join('\n'),
        ] : []),
        ...(assessment?.english?.status === 'pending' ? [labels.english] : []),
        evidence.map(item => '- ' + evidenceMarkdown(item) + ' · “' + inline(item.quote) + '”').join('\n'),
      ].join('\n\n');
      return [{ id: question.id, markdown }];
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

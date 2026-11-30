import React, { useEffect, useState } from 'react';
import { evidenceHref } from '../server/evidence.js';
import { api } from './api.js';
import { useLocale } from './locale.jsx';
import { Markdown } from './markdown.jsx';
import { ConnectionPicker, EffortField, useAction, useCodexCatalog, useConnectionChoice } from './workbench-fields.jsx';

function GuidedSources({ items }) {
  const { t } = useLocale();
  return <ul className="evidence-links">{items.map((source, index) => <li key={evidenceHref(source) + index}>
    <a href={evidenceHref(source)} target="_blank" rel="noreferrer">
      {[source.title, source.version, t('guided.pdfPage', { page: source.page }), source.label].filter(Boolean).join(' · ')}
    </a>
    <div><q>{source.quote}</q></div>
  </li>)}</ul>;
}

export function GuidedOverviewSources({ evidence }) {
  const { t } = useLocale();
  if (!evidence?.length) return null;
  return <aside className="panel" aria-labelledby="guided-overview-sources">
    <h2 id="guided-overview-sources">{t('guided.overviewSources')}</h2>
    <GuidedSources items={evidence}/>
  </aside>;
}

export function GuidedReading({ job, library, onError }) {
  const { t } = useLocale();
  const [snapshot, setSnapshot] = useState(job);
  const [run, busy] = useAction(onError);
  const path = 'jobs/' + job.id;
  const { guidedPlan: plan, guidedPosition: position, guidedExercise: state } = snapshot;
  const attempts = state?.attempts ?? [];
  const progress = state?.questions ?? {};
  const repair = state?.repairStack.at(-1);
  const module = plan.modules.find(item => item.id === position?.moduleId);
  const question = module?.questions.find(item => item.id === position.questionId);
  const target = repair ?? question;
  const history = attempts.filter(item => item.targetId === target?.id);
  const latest = history.at(-1);
  const previous = attempts.at(-1);
  const independent = !repair && previous?.depth > 0 && previous.questionId === question?.id;
  const running = latest?.status === 'running';
  const canRepair = latest?.result?.repair && !attempts.some(item => item.targetId === latest.result.repair.id);

  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const value = await api(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setSnapshot(value);
        if (value.guidedExercise?.attempts.at(-1)?.status === 'running') timer = setTimeout(poll, 500);
      } catch (error) {
        if (controller.signal.aborted) return;
        onError(error.message);
        timer = setTimeout(poll, 1800);
      }
    }
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, busy, onError]);

  function command(action, options) {
    return run(async () => setSnapshot(await api(path + '/guided-exercise', { method: 'POST',
      json: { action, targetId: target.id, afterAttemptId: latest?.id ?? null, ...options },
    })));
  }

  const questions = plan.modules.flatMap(item => item.questions);
  const questionById = new Map(questions.map(item => [item.id, item]));
  const verified = questions.filter(item => progress[item.id]?.verifiedAttemptId).length;
  const deferred = questions.filter(item => progress[item.id]?.deferredAt).length;
  return <>
    <section className="panel guided-route" aria-labelledby="guided-route-title">
      <h2 id="guided-route-title">{t('guided.route')}</h2>
      <ol>
        {plan.modules.map(item => <li key={item.id}>
          <h3>{item.title}</h3>
          <p>{item.objective}</p>
          <GuidedSources items={item.evidence}/>
          <dl>
            <dt>{t('guided.questionCount')}</dt><dd>{item.questions.length}</dd>
            <dt>{t('guided.passCriteria')}</dt><dd>{item.passCriteria}</dd>
          </dl>
        </li>)}
      </ol>
      {plan.missing.length > 0 && <>
        <h3>{t('guided.missing')}</h3>
        <ul>{plan.missing.map(({ topic, reason }) => <li key={topic}>{t('guided.topic.' + topic)} · {reason}</li>)}</ul>
      </>}
      {question && <a href="#guided-core-question">{t('guided.openQuestion')}</a>}
    </section>
    <section className="panel exercise" id="guided-core-question" aria-labelledby="guided-question-title">
      <div className="row-between">
        <h2 id="guided-question-title">{t('guided.coreQuestion')}</h2>
        <span className="muted">{t('guided.progress', { verified, total: questions.length, deferred })}</span>
      </div>
      {question ? <>
        <p className="muted">{module.title}</p>
        <GuidedQuestion question={question} evidence={module.evidence}/>
        {progress[question.id]?.understoodAttemptId && question.answerLanguage === 'en' &&
          !progress[question.id]?.englishAttemptId && <p role="status">{t('guided.englishPending')}</p>}
        {repair && <div className="feedback">
          <h3>{t('guided.repairLevel', { depth: state.repairStack.length })}</h3>
          <Markdown>{repair.markdown}</Markdown>
          <GuidedQuestion question={repair} evidence={repair.evidence}/>
        </div>}
        {history.slice(0, -1).map((attempt, index) => <details key={attempt.id}>
          <summary>{t('guided.previousAttempt', { count: index + 1 })}</summary>
          <AttemptFeedback {...{ attempt, questionById }}/>
        </details>)}
        {latest && <AttemptFeedback attempt={latest} questionById={questionById}/>}
        <ExerciseActions key={target.id} {...{ job, library, latest, busy, running, repair, canRepair, command, independent }}
          verified={Boolean(progress[question.id]?.verifiedAttemptId)}/>
      </> : <p>{t('guided.noCurrentQuestion')}</p>}
    </section>
  </>;
}

function GuidedQuestion({ question, evidence }) {
  const { t, language } = useLocale();
  const primary = language === 'en' ? 'en' : 'zh';
  const secondary = primary === 'en' ? 'zh' : 'en';
  return <>
    {[primary, secondary].map(lang => <div key={lang} lang={lang === 'zh' ? 'zh-CN' : 'en'}>
      <Markdown>{question.prompt[lang]}</Markdown>
    </div>)}
    {question.answerLanguage === 'en' && <p className="muted">{t('guided.answerInEnglish')}</p>}
    <p><strong>{t('guided.passCriteria')}</strong> · {question.rubric}</p>
    <GuidedSources items={evidence}/>
  </>;
}

function AttemptFeedback({ attempt, questionById }) {
  const { t, language } = useLocale();
  const { result, draft, status } = attempt;
  return <div className="feedback">
    <strong>{t('guided.submittedAnswer')}</strong>
    <blockquote className="guided-answer">{attempt.answer}</blockquote>
    {status !== 'completed' && <p role="status">{t('guided.feedback.' + status)}</p>}
    {(result?.markdown || draft) && <Markdown>{result?.markdown || draft}</Markdown>}
    {result?.assessments.map(({ targetId, understanding, english, evidence }) => <div key={targetId}>
      {targetId !== attempt.targetId && <h4>{questionById.get(targetId)?.prompt[language]}</h4>}
      <p><strong>{t('guided.understanding.' + understanding.status)}</strong></p>
      {[['met', 'guided.met'], ['missing', 'guided.gaps'], ['excerpts', 'guided.answerEvidence']].map(([field, label]) =>
        understanding[field].length > 0 && <div key={field}>
          <strong>{t(label)}</strong>
          <ul>{understanding[field].map((text, index) => <li key={index}>{field === 'excerpts' ? <q>{text}</q> : text}</li>)}</ul>
        </div>)}
      {english && <p><strong>{t('guided.english.' + english.status)}</strong> · {english.feedback}
        {english.excerpt && <> · <q>{english.excerpt}</q></>}</p>}
      <GuidedSources items={evidence}/>
    </div>)}
    {result?.example && <>
      <h3>{t('guided.workedExample')}</h3>
      <Markdown>{result.example}</Markdown>
    </>}
  </div>;
}

function ExerciseActions({ job, library, latest, busy, running, repair, canRepair, command, verified, independent }) {
  const { t } = useLocale();
  const [answer, setAnswer] = useState('');
  const [connectionId, setConnection] = useConnectionChoice(library, latest?.connectionId ?? job.connectionId);
  const [effort, setEffort] = useState('connection');
  const model = library.connections.find(item => item.id === connectionId);
  const catalog = useCodexCatalog(model?.provider === 'codex');
  const retryable = ['failed', 'cancelled', 'interrupted'].includes(latest?.status);
  if (running) return <button type="button" disabled={busy} onClick={() => command('stop')}>{t('guided.stop')}</button>;
  if (verified) return <button className="primary" type="button" disabled={busy}
    onClick={() => command('continue')}>{t('guided.continue')}</button>;
  const repairPassed = repair && latest?.result?.assessments[0]?.passed;
  const example = Boolean(latest?.result?.example);
  const partial = latest?.result?.assessments.find(item => item.targetId === latest.targetId)?.understanding.status === 'partial';
  const submitLabel = partial && !independent ? 'guided.supplement' : 'guided.submit';
  return <form onSubmit={event => {
    event.preventDefault();
    if (!busy && connectionId && answer.trim()) command('submit', { connectionId, effort, answer });
  }}>
    {!repairPassed && !example && <>
      <label>{t('guided.answer')}<textarea rows="4" value={answer} onChange={event => setAnswer(event.target.value)} maxLength={6000}/></label>
      <div className="actions">
        <ConnectionPicker library={library} value={connectionId} onChange={setConnection}
          label={t('connection')} placeholder={t('chooseConnection')} localModel={t('localModel')}/>
        <EffortField connection={model} catalog={catalog} value={effort} onChange={setEffort} inherit localize label={t('effort')}/>
        <button className="primary" disabled={busy || !answer.trim() || !connectionId}>{t(submitLabel)}</button>
        {retryable && <button type="button" disabled={busy || !connectionId}
          onClick={() => command('retry', { connectionId, effort })}>{t('guided.retryFeedback')}</button>}
      </div>
    </>}
    <div className="actions">
      {canRepair && <button type="button" disabled={busy} onClick={() => command('repair')}>{t('guided.openRepair')}</button>}
      {repair && <button type="button" disabled={busy} onClick={() => command('return')}>{t('guided.return')}</button>}
      <button type="button" disabled={busy} onClick={() => command('defer')}>{t('guided.defer')}</button>
    </div>
  </form>;
}

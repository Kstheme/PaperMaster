import React, { useEffect, useState } from 'react';
import { evidenceHref } from '../server/evidence.js';
import { api, download } from './api.js';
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

export function GuidedReading({ job, library, onError, onNote }) {
  const { t, language } = useLocale();
  const [snapshot, setSnapshot] = useState(job);
  const [run, busy] = useAction(onError);
  const path = 'jobs/' + job.id;
  const { guidedPlan: plan, guidedPosition: position, guidedExercise: state, guidedProgress: totals,
    guidedTurn: turn, guidedReport: report, guidedReportDifference: difference } = snapshot;
  const attempts = state?.attempts ?? [];
  const progress = state?.questions ?? {};
  const repair = position && state?.repairStack.at(-1);
  const module = plan.modules.find(item => item.id === position?.moduleId);
  const question = module?.questions.find(item => item.id === position.questionId);
  const target = repair ?? question;
  const history = attempts.filter(item => item.targetId === target?.id);
  const latest = history.at(-1);
  const previous = attempts.at(-1);
  const originalHistory = repair ? attempts.filter(item => item.targetId === question?.id) : [];
  const earlierRepairs = state?.repairStack.slice(0, -1) ?? [];
  const running = latest?.status === 'running';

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

  function focusPanel(id) {
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }

  useEffect(() => {
    if (window.location.hash === '#guided-report') focusPanel('guided-report');
  }, [path]);

  function command(action, options) {
    return run(async () => {
      const updated = await api(path + '/guided-exercise', { method: 'POST',
        json: { action, targetId: turn.targetId, afterAttemptId: turn.afterAttemptId, ...options },
      });
      setSnapshot(updated);
      if (action === 'finish') focusPanel('guided-report');
      if (action === 'reopen' || action === 'resume') focusPanel('guided-core-question');
    });
  }

  const questions = plan.modules.flatMap(item => item.questions);
  const questionById = new Map(questions.map(item => [item.id, item]));
  const reviewQuestionId = totals.nextPosition?.questionId ?? questions.find(({ id }) => totals.statuses[id] === 'deferred')?.id;
  const locked = busy || previous?.status === 'running';
  const removable = plan.modules.filter(item => item.questions.every(({ id }) =>
    !progress[id] && !attempts.some(attempt => attempt.questionId === id)));
  return <>
    <section className="panel guided-route" aria-labelledby="guided-route-title">
      <h2 id="guided-route-title">{t('guided.route')}</h2>
      <p role="status">{t('guided.progress', { ...totals, mastered: totals.masteredModuleIds.length })}</p>
      {totals.masteredAll && <p role="status"><strong>{t('guided.masteredScope')}</strong></p>}
      <ol>
        {plan.modules.map(item => <li key={item.id}>
          <h3>{item.title}</h3>
          {totals.masteredModuleIds.includes(item.id) && <strong>{t('guided.masteredModule')}</strong>}
          <p>{item.objective}</p>
          <GuidedSources items={item.evidence}/>
          <dl>
            <dt>{t('guided.questionCount')}</dt><dd>{item.questions.length}</dd>
            <dt>{t('guided.passCriteria')}</dt><dd>{item.passCriteria}</dd>
          </dl>
          {item.questions.filter(({ id }) => totals.statuses[id] === 'deferred').map(question => <div className="guided-deferred"
            id={'guided-route-question-' + question.id} tabIndex={-1} key={question.id}>
            <button type="button" disabled={locked} onClick={() => command('reopen', { questionId: question.id })}>
              {t('guided.reopen')}
            </button>
            <span>{question.prompt[language]}</span>
          </div>)}
          {item.questions.filter(({ id }) => totals.statuses[id] === 'unverified').map(question => <p key={question.id}
            id={'guided-route-question-' + question.id} tabIndex={-1}>
            {question.prompt[language]} · {t(totals.englishPending.includes(question.id) ? 'guided.englishPending' : 'guided.pendingVerification')}
          </p>)}
        </li>)}
      </ol>
      {plan.missing.length > 0 && <>
        <h3>{t('guided.missing')}</h3>
        <ul>{plan.missing.map(({ topic, reason }) => <li key={topic}>{t('guided.topic.' + topic)} · {reason}</li>)}</ul>
      </>}
      <div className="actions">
        {question && <a href="#guided-core-question">{t(repair ? 'guided.resumeRepair' : 'guided.openQuestion')}</a>}
        {!question && totals.nextPosition && <button type="button" disabled={locked} onClick={() => command('resume')}>{t('guided.continue')}</button>}
        {report && <a href="#guided-report">{t('guided.viewReport')}</a>}
        {!totals.masteredAll && !difference && <button type="button" disabled={locked} onClick={() => command('finish')}>{t(report ? 'guided.refreshReport' : 'guided.finish')}</button>}
      </div>
      <RouteRevision {...{ library, removable }} canAddPrerequisite={turn.canAddPrerequisite} disabled={locked} preferred={job.connectionId}
        changes={snapshot.guidedRouteChanges ?? []}
        onRevise={options => run(async () => {
          setSnapshot(await api(path + '/guided-route', { method: 'POST', json: options }));
          return true;
        })}/>
    </section>
    <section className="panel exercise" id="guided-core-question" tabIndex={-1} aria-labelledby="guided-question-title">
      <h2 id="guided-question-title">{t('guided.coreQuestion')}</h2>
      {question ? <>
        <p className="muted">{module.title}</p>
        <GuidedQuestion question={question} evidence={module.evidence}/>
        {question.answerLanguage === 'en' && totals.statuses[question.id] === 'verified' &&
          <p role="status">{t('guided.understanding.passed')} · {t('guided.english.passed')}</p>}
        {totals.englishPending.includes(question.id) && <p role="status">{t('guided.englishPending')}</p>}
        {repair && <div className="feedback">
          {originalHistory.length > 0 && <details>
            <summary>{t('guided.originalFeedback')}</summary>
            {originalHistory.map(attempt => <AttemptFeedback key={attempt.id} {...{ attempt, questionById }}/>)}
          </details>}
          {earlierRepairs.map((step, index) => <details key={step.id}>
            <summary>{t('guided.repairLevel', { depth: index + 1 })}</summary>
            <Markdown>{step.markdown}</Markdown>
            <GuidedQuestion question={step} evidence={step.evidence}/>
            {attempts.filter(item => item.targetId === step.id).map(attempt =>
              <AttemptFeedback key={attempt.id} {...{ attempt, questionById }}/>)}
          </details>)}
          <h3>{t('guided.repairLevel', { depth: state.repairStack.length })}</h3>
          <Markdown>{repair.markdown}</Markdown>
          <GuidedQuestion question={repair} evidence={repair.evidence}/>
        </div>}
        {history.slice(0, -1).map((attempt, index) => <details key={attempt.id}>
          <summary>{t('guided.previousAttempt', { count: index + 1 })}</summary>
          <AttemptFeedback {...{ attempt, questionById }}/>
        </details>)}
        {latest && <AttemptFeedback attempt={latest} questionById={questionById}/>}
        <ExerciseActions key={target.id} {...{ job, library, latest, busy, running, repair, command }}
          canRepair={turn.canRepair} canSupplement={turn.canSupplement}
          englishOnly={!repair && totals.englishPending.includes(question.id)} verified={!repair && totals.statuses[question.id] === 'verified'}/>
      </> : <p>{t(totals.nextPosition ? 'guided.resumeFromRoute' : 'guided.noCurrentQuestion')}</p>}
    </section>
    {report && <GuidedReport key={report.id} {...{ report, path, onError, onNote, difference, totals, locked, reviewQuestionId }}
      refresh={() => command('finish')} paperTitle={plan.paper.title}/>}
  </>;
}

function RouteRevision({ library, preferred, changes, removable, canAddPrerequisite, disabled, onRevise }) {
  const { t } = useLocale();
  const [operation, setOperation] = useState('add');
  const [detail, setDetail] = useState('');
  const [connectionId, setConnection] = useConnectionChoice(library, preferred);
  const adding = operation === 'add';
  return <>
    <details className="guided-revision">
      <summary>{t('guided.reviseRoute')}</summary>
      <form onSubmit={async event => {
        event.preventDefault();
        if (disabled || !detail.trim()) return;
        const fields = new FormData(event.currentTarget);
        if (await onRevise({ operation, detail, reason: adding ? fields.get('reason') : 'reader',
          moduleId: fields.get('moduleId'), connectionId })) setDetail('');
      }}>
        <label>{t('guided.routeOperation')}<select value={operation} onChange={event => setOperation(event.target.value)}>
          <option value="add">{t('guided.routeAdd')}</option>
          <option value="remove" disabled={!removable.length}>{t('guided.routeRemove')}</option>
        </select></label>
        {adding ? <>
          <label>{t('guided.routeReason')}<select name="reason" required>
            <option value="reader">{t('guided.reason.reader')}</option>
            <option value="omission">{t('guided.reason.omission')}</option>
            {canAddPrerequisite && <option value="prerequisite">{t('guided.reason.prerequisite')}</option>}
          </select></label>
          <ConnectionPicker library={library} value={connectionId} onChange={setConnection}
            label={t('connection')} placeholder={t('chooseConnection')} localModel={t('localModel')}/>
        </> : <label>{t('guided.routeModule')}<select name="moduleId" required>
          {removable.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>}
        <label>{t('guided.routeDetail')}<textarea required rows="2" maxLength={1200} value={detail}
          onChange={event => setDetail(event.target.value)}/></label>
        <button disabled={disabled || !detail.trim() || (adding ? !connectionId : !removable.length)}>{t('guided.applyRoute')}</button>
      </form>
    </details>
    {changes.length > 0 && <details className="guided-revision" open>
      <summary>{t('guided.routeHistory')}</summary>
      <ol>{changes.toReversed().map(change => <li key={change.id}>
        <strong>{t('guided.reason.' + change.reason)}</strong> · {change.detail}
        {change.added.map(item => <p key={item.id}>{t('guided.routeAdded', { title: item.title })}</p>)}
        {change.removed.map(item => <p key={item.id}>{t('guided.routeRemoved', { title: item.title })}</p>)}
        <p>{t('guided.routeTotal', change)}</p>
      </li>)}</ol>
    </details>}
  </>;
}

function GuidedReport({ report, path, paperTitle, onError, onNote, difference, totals, locked, reviewQuestionId, refresh }) {
  const { t } = useLocale();
  const [selected, setSelected] = useState([]);
  const [saved, setSaved] = useState(false);
  const [run, busy] = useAction(onError);
  function select(id, checked) {
    setSelected(current => checked ? [...current, id] : current.filter(item => item !== id));
    setSaved(false);
  }
  return <section className="panel guided-report" id="guided-report" tabIndex={-1} aria-labelledby="guided-report-title">
    <h2 id="guided-report-title">{report.title}</h2>
    {difference && <div>
      <p role="status">{t(difference.savedVerified === totals.verified ? 'guided.reportChangedScope' : 'guided.reportDifference',
        { saved: difference.savedVerified, current: totals.verified, changed: difference.changedQuestionIds.length })}
        {totals.englishPending.length > 0 && <> {t('guided.englishRemaining', { count: totals.englishPending.length })}</>}</p>
      <div className="actions">
        {reviewQuestionId && <a href={'#guided-route-question-' + reviewQuestionId}>{t('guided.viewUnverified')}</a>}
        <button type="button" disabled={locked || busy} onClick={refresh}>{t('guided.refreshSavedReport')}</button>
      </div>
    </div>}
    <Markdown>{report.intro}</Markdown>
    <div className="actions">
      <button type="button" disabled={busy} onClick={() => run(async () => {
        const blob = await api(path + '/guided-report?format=markdown', { blob: true });
        download(blob, paperTitle + ' · ' + report.title + '.md');
      })}>{t('guided.downloadReport')}</button>
      <button type="button" disabled={busy || !selected.length} onClick={() => run(async () => {
        await api(path + '/guided-report/note', { method: 'POST', json: { reportId: report.id, passageIds: selected } });
        setSelected([]);
        setSaved(true);
        onNote();
      })}>{t('guided.addPassages')}</button>
      {saved && <span role="status">{t('addedToNote')}</span>}
    </div>
    <h3>{report.masteredTitle}</h3>
    {report.masteredModules.length
      ? <ul>{report.masteredModules.map((title, index) => <li key={index}>{title}</li>)}</ul>
      : <p className="muted">{t('guided.none')}</p>}
    {report.groups.map(group => <section key={group.id} aria-label={group.title}>
      <h3>{group.title}</h3>
      {group.passages.length ? group.passages.map(item => <div className="guided-passage" key={item.id}>
        <Markdown>{item.markdown}</Markdown>
        <label className="checkbox"><input type="checkbox" checked={selected.includes(item.id)} disabled={busy}
          onChange={event => select(item.id, event.target.checked)}/>{t('guided.selectPassage')}</label>
      </div>) : <p className="muted">{t('guided.none')}</p>}
    </section>)}
    {report.materials && <Markdown>{report.materials}</Markdown>}
  </section>;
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
    {result?.assessments?.filter(item => item.understanding).map(({ targetId, understanding, english, evidence }) => <div key={targetId}>
      {targetId !== attempt.targetId && <h4>{questionById.get(targetId)?.prompt[language]}</h4>}
      <p><strong>{t('guided.understanding.' + understanding.status)}</strong></p>
      {[['met', 'guided.met'], ['missing', 'guided.gaps'], ['excerpts', 'guided.answerEvidence']].map(([field, label]) =>
        understanding[field]?.length > 0 && <div key={field}>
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

function ExerciseActions({ job, library, latest, busy, running, repair, canRepair, command, verified, canSupplement, englishOnly }) {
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
  const submitLabel = canSupplement ? 'guided.supplement' : 'guided.submit';
  return <form onSubmit={event => {
    event.preventDefault();
    if (!busy && connectionId && answer.trim()) command('submit', { connectionId, effort, answer, supplement: canSupplement });
  }}>
    {!repairPassed && !example && <>
      <label>{t(englishOnly ? 'guided.answerEnglishOnly' : 'guided.answer')}<textarea rows="4" value={answer} onChange={event => setAnswer(event.target.value)} maxLength={6000}/></label>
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

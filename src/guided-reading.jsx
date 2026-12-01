import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { EvidenceCard } from './evidence-card.jsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, ClipboardList, MessagesSquare, Route } from 'lucide-react';
import { api, download } from './api.js';
import { useLocale } from './locale.jsx';
import { Markdown } from './markdown.jsx';
import { ConnectionPicker, useAction, useConnectionChoice } from './workbench-fields.jsx';
import { GuidedConversation } from './guided-conversation.jsx';
import { GuidedRoadmap } from './guided-roadmap.jsx';
import './guided-workspace.css';

const views = [
  ['conversation', 'guided.conversation', MessagesSquare],
  ['route', 'guided.route', Route],
  ['overview', 'guided.overview', BookOpen],
  ['report', 'guided.report', ClipboardList],
];

function initialView(job) {
  const link = new URL(window.location.href);
  if (link.hash === '#guided-report') return 'report';
  if (link.hash.startsWith('#guided-route-question-')) return 'route';
  if (link.searchParams.get('job') === job.id && ['chapter', 'thread', 'highlight'].some(key => link.searchParams.has(key))) return 'overview';
  return !job.guidedPosition && job.guidedReport ? 'report' : 'conversation';
}

export function useGuidedViewport(session, panel, path, ready) {
  // A small screen can open below the library and paper headers. Bring the session
  // into view once, then leave scrolling and keyboard focus under reader control.
  useLayoutEffect(() => {
    const el = session.current;
    if (el && el.getBoundingClientRect().top > window.innerHeight * .45) el.scrollIntoView({ block: 'start' });
  }, [path, ready]);

  useLayoutEffect(() => {
    if (!ready) return;
    const el = panel.current;
    const viewport = window.visualViewport;
    function fit() {
      const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const height = Math.floor(bottom - Math.max(0, el.getBoundingClientRect().top) - 10);
      el.style.setProperty('--guided-chat-height', Math.max(250, height) + 'px');
    }
    fit();
    const resize = new ResizeObserver(fit);
    const nav = session.current.querySelector(':scope > nav');
    if (nav) resize.observe(nav);
    const header = session.current.closest('main')?.querySelector('.guided-paper-details');
    if (header) resize.observe(header);
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true });
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    return () => {
      resize.disconnect();
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit);
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
    };
  }, [ready]);
}

export function GuidedReading({ job, library, onError, onNote, overview }) {
  const { t } = useLocale();
  const [snapshot, setSnapshot] = useState(job);
  const [view, setView] = useState(() => initialView(job));
  const [run, busy] = useAction(onError);
  const panel = useRef(null);
  const session = useRef(null);
  const path = 'jobs/' + job.id;
  const { guidedPlan: plan, guidedPosition: position, guidedExercise: state, guidedProgress: totals,
    guidedTurn: turn, guidedReport: report, guidedReportDifference: difference } = snapshot;
  const attempts = state?.attempts ?? [];
  const locked = busy || attempts.at(-1)?.status === 'running';
  const progress = state?.questions ?? {};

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

  useGuidedViewport(session, panel, path, view === 'conversation');

  function openView(next, focusId) {
    if (window.location.hash === '#guided-report' || window.location.hash.startsWith('#guided-route-question-')) {
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState(window.history.state, '', url);
    }
    setView(next);
    if (focusId) requestAnimationFrame(() => document.getElementById(focusId)?.focus());
  }

  function command(action, options) {
    return run(async () => {
      const updated = await api(path + '/guided-exercise', { method: 'POST',
        json: { action, targetId: turn.targetId, afterAttemptId: turn.afterAttemptId, ...options },
      });
      setSnapshot(updated);
      if (action === 'finish' || (action === 'continue' && !updated.guidedPosition && updated.guidedReport)) {
        openView('report', 'guided-report');
      } else if (['navigate', 'reopen', 'resume'].includes(action)) {
        openView('conversation', 'guided-core-question');
      }
      return updated;
    });
  }

  const removable = plan.modules.filter(item => item.questions.every(({ id }) =>
    !progress[id] && !attempts.some(attempt => attempt.questionId === id)));
  const reviewQuestionId = totals.nextPosition?.questionId ?? plan.modules.flatMap(item => item.questions)
    .find(({ id }) => totals.statuses[id] === 'deferred')?.id;

  function reviewQuestion() {
    setView('route');
    const hash = '#guided-route-question-' + reviewQuestionId;
    requestAnimationFrame(() => {
      if (window.location.hash !== hash) window.location.hash = hash;
      else document.getElementById(hash.slice(1))?.focus();
    });
  }

  return <section className="guided-session" ref={session} aria-label={t('mode.guided')}>
    <nav className="guided-session-nav" aria-label={t('mode.guided')}>
      {views.filter(([id]) => id !== 'overview' || overview).map(([id, label, Icon]) =>
        <Button type="button" key={id} aria-pressed={id === view} onClick={() => openView(id)}>
          <Icon size={16} aria-hidden="true"/>{t(label)}
        </Button>)}
    </nav>
    <div ref={panel} className="guided-session-body">
      <div hidden={view !== 'conversation'}>
        <GuidedConversation job={snapshot} {...{ library, busy, command }} onReport={() => openView('report', 'guided-report')}/>
      </div>
      {view === 'overview' && overview}
      {view === 'route' && <section className="guided-route" aria-labelledby="guided-route-title">
        <h2 id="guided-route-title">{t('guided.route')}</h2>
        <p className="guided-progress-summary" role="status">{t('guided.progress', { ...totals, mastered: totals.masteredModuleIds.length })}</p>
        <GuidedRoadmap {...{ plan, position, locked }} totals={{ ...totals, questions: progress }} repairing={Boolean(state?.repairStack?.length)}
          onNavigate={questionId => command('navigate', { questionId })} onCurrent={() => openView('conversation', 'guided-core-question')}/>
        {plan.missing.length > 0 && <details className="guided-revision"><DisclosureTrigger>{t('guided.missing')}</DisclosureTrigger>
          <ul>{plan.missing.map(({ topic, reason }) => <li key={topic}>{t('guided.topic.' + topic)} · {reason}</li>)}</ul>
        </details>}
        <RouteRevision {...{ library, removable }} canAddPrerequisite={turn.canAddPrerequisite} disabled={locked} preferred={job.connectionId}
          changes={snapshot.guidedRouteChanges ?? []} onRevise={options => run(async () => {
            setSnapshot(await api(path + '/guided-route', { method: 'POST', json: options }));
            return true;
          })}/>
      </section>}
      {view === 'report' && <div className="guided-report-view">
        {report && <GuidedReport key={report.id} {...{ report, path, onError, onNote, difference, totals, locked, reviewQuestionId }}
          onReview={reviewQuestion} refresh={() => command('finish')} paperTitle={plan.paper.title}/>}
        {!report && <h2>{t('guided.report')}</h2>}
        <div className="actions">
          {!totals.masteredAll && !difference && <Button type="button" disabled={locked}
            onClick={() => command('finish')}>{t(report ? 'guided.refreshReport' : 'guided.finish')}</Button>}
          {report && <Button type="button" onClick={() => openView(position || totals.nextPosition ? 'conversation' : 'route')}>
            {t(position || totals.nextPosition ? 'guided.continue' : 'guided.route')}</Button>}
        </div>
      </div>}
    </div>
  </section>;
}

function RouteRevision({ library, preferred, changes, removable, canAddPrerequisite, disabled, onRevise }) {
  const { t } = useLocale();
  const [operation, setOperation] = useState('add');
  const [detail, setDetail] = useState('');
  const [connectionId, setConnection] = useConnectionChoice(library, preferred);
  const adding = operation === 'add';
  return <>
    <details className="guided-revision">
      <DisclosureTrigger>{t('guided.reviseRoute')}</DisclosureTrigger>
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
        <Button disabled={disabled || !detail.trim() || (adding ? !connectionId : !removable.length)}>{t('guided.applyRoute')}</Button>
      </form>
    </details>
    {changes.length > 0 && <details className="guided-revision">
      <DisclosureTrigger>{t('guided.routeHistory')}</DisclosureTrigger>
      <ol>{changes.toReversed().map(change => <li key={change.id}>
        <strong>{t('guided.reason.' + change.reason)}</strong> · {change.detail}
        {change.added.map(item => <p key={item.id}>{t('guided.routeAdded', { title: item.title })}</p>)}
        {change.removed.map(item => <p key={item.id}>{t('guided.routeRemoved', { title: item.title })}</p>)}
        <p>{t('guided.routeTotal', change)}</p>
      </li>)}</ol>
    </details>}
  </>;
}

// Saved reports append their PDF links and excerpts as a final Markdown list.
// Keep those in the original snapshot for downloads and notes.
function reportReadingText(markdown = '') {
  return markdown.trimEnd().replace(/(?:\r?\n- \[.*\]\(<[^>\n]+>\) · “.*”)+$/u, '').trimEnd();
}

function GuidedReport({ report, path, paperTitle, onError, onNote, difference, totals, locked, reviewQuestionId, onReview, refresh }) {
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
        {reviewQuestionId && <Button type="button" onClick={onReview}>{t('guided.viewUnverified')}</Button>}
        <Button type="button" disabled={locked || busy} onClick={refresh}>{t('guided.refreshSavedReport')}</Button>
      </div>
    </div>}
    <Markdown>{report.intro}</Markdown>
    <div className="actions">
      <Button type="button" disabled={busy} onClick={() => run(async () => {
        const blob = await api(path + '/guided-report?format=markdown', { blob: true });
        download(blob, paperTitle + ' · ' + report.title + '.md');
      })}>{t('guided.downloadReport')}</Button>
      <Button type="button" disabled={busy || !selected.length} onClick={() => run(async () => {
        await api(path + '/guided-report/note', { method: 'POST', json: { reportId: report.id, passageIds: selected } });
        setSelected([]);
        setSaved(true);
        onNote();
      })}>{t('guided.addPassages')}</Button>
      {saved && <span role="status">{t('addedToNote')}</span>}
    </div>
    <h3>{report.masteredTitle}</h3>
    {report.masteredModules.length
      ? <ul>{report.masteredModules.map((title, index) => <li key={index}>{title}</li>)}</ul>
      : <p className="muted">{t('guided.none')}</p>}
    {report.groups.map(group => <section key={group.id} aria-label={group.title}>
      <h3>{group.title}</h3>
      {group.passages.length ? group.passages.map(item => <div className="guided-passage" key={item.id}>
        <Markdown>{reportReadingText(item.markdown)}</Markdown>
        {item.markdown.trimEnd() !== reportReadingText(item.markdown) && <EvidenceCard>
          <Markdown>{item.markdown.slice(reportReadingText(item.markdown).length)}</Markdown>
        </EvidenceCard>}
        <label className="checkbox"><input type="checkbox" checked={selected.includes(item.id)} disabled={busy}
          onChange={event => select(item.id, event.target.checked)}/>{t('guided.selectPassage')}</label>
      </div>) : <p className="muted">{t('guided.none')}</p>}
    </section>)}
    {report.materials && <Markdown>{report.materials}</Markdown>}
  </section>;
}

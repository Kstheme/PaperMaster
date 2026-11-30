import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { EvidenceCard } from './evidence-card.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Markdown } from './markdown.jsx';
import { useLocale } from './locale.jsx';
import { ConnectionPicker, EffortField, EffortInfo, EvidenceLinks, modelTool, useAction, useToolCatalog, useConnectionChoice } from './workbench-fields.jsx';

const running = turn => turn?.status === 'running';

export function Followups({ job, library, open, onHide, intent, currentChapter, initialThread, initialTurn, onNote, onError }) {
  const selectedKey = 'papermaster.followup.thread.' + job.id;
  const [threads, setThreads] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [threadId, selectThread] = useState(() => initialThread || localStorage.getItem(selectedKey));
  const [origin, setOrigin] = useState(null);
  const [question, setQuestion] = useState('');
  const [connection, setConnection] = useConnectionChoice(library, job.connectionId);
  const [effort, setEffort] = useState('connection');
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState('');
  const [run, busy] = useAction(onError);
  const pending = useRef(null);
  const input = useRef(null);
  const turns = useRef(null);
  const appliedLink = useRef(false);
  const chosen = library.connections.find(item => item.id === connection);
  const catalog = useToolCatalog(open ? modelTool(chosen?.provider) : undefined);
  const { t } = useLocale();
  const connectionLabels = { label: t('connection'), placeholder: t('chooseConnection'), localModel: t('localModel') };
  const path = 'jobs/' + job.id + '/followups';
  const thread = threads.find(item => item.id === threadId);
  const latest = thread?.turns.at(-1);
  const incomplete = latest?.status && latest.status !== 'completed';
  const position = thread?.origin || origin || currentChapter;
  const generating = threads.some(item => running(item.turns.at(-1)));

  useEffect(() => {
    if (busy) return;
    let ignore = false;
    let timer;
    async function refresh() {
      try {
        const items = await api(path);
        if (ignore) return;
        setThreads(items);
        setLoaded(true);
        selectThread(current => current === '' || items.some(item => item.id === current) ? current
          : (items.find(item => running(item.turns.at(-1))) || items[0])?.id || '');
        if (items.some(item => running(item.turns.at(-1)))) timer = setTimeout(refresh, 400);
      } catch (error) {
        if (ignore) return;
        if (open || generating) timer = setTimeout(refresh, 1500);
        if (open) onError(error.message);
      }
    }
    if (open || generating) refresh();
    return () => { ignore = true; clearTimeout(timer); };
  }, [path, open, busy, generating, onError]);

  useEffect(() => {
    if (threadId) localStorage.setItem(selectedKey, threadId);
    else if (threadId === '') localStorage.removeItem(selectedKey);
  }, [selectedKey, threadId]);

  useEffect(() => {
    if (!intent) return;
    resetComposer('');
    const { suggestedQuestion, ...position } = intent.position;
    setOrigin(position);
    if (suggestedQuestion) setQuestion(suggestedQuestion);
    input.current?.focus({ preventScroll: true });
  }, [intent]);

  const latestId = latest?.id;
  useEffect(() => {
    const scroller = turns.current;
    if (!open || !latestId || !scroller) return;
    const linked = !appliedLink.current && threadId === initialThread && initialTurn;
    const target = linked && document.getElementById('followup-turn-' + initialTurn);
    const latestTurn = document.getElementById('followup-turn-' + latestId);
    const turn = target || latestTurn;
    if (turn) scroller.scrollTop += turn.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    appliedLink.current ||= Boolean(target);
  }, [open, threadId, latestId, initialThread, initialTurn]);

  function resetComposer(id) {
    selectThread(id);
    setQuestion('');
    setDraft(null);
    setMessage('');
    pending.current = null;
  }

  function newQuestion() {
    resetComposer('');
    setOrigin(null);
    input.current?.focus({ preventScroll: true });
  }

  function remember(next) {
    setThreads(items => [next, ...items.filter(item => item.id !== next.id)]);
  }

  function ask(event) {
    event.preventDefault();
    const text = question.trim();
    if (!loaded || busy || !text || !position || incomplete) return;
    if (pending.current?.question !== text || pending.current?.selected !== threadId) {
      pending.current = { question: text, selected: threadId, threadId: threadId || crypto.randomUUID(), turnId: crypto.randomUUID() };
    }
    const attempt = pending.current;
    const { selected, ...request } = attempt;
    run(async () => {
      const next = await api(path + '?background=1', { method: 'POST', json: { ...request, position, connectionId: connection, effort } });
      remember(next);
      if (pending.current !== attempt) return;
      resetComposer(next.id);
    });
  }

  function stop(turn) {
    run(async () => remember(await api(path + '/' + thread.id + '/stop', { method: 'POST', json: { turnId: turn.id, attempt: turn.attempt } })));
  }

  function retry(turn) {
    run(async () => remember(await api(path + '?background=1', { method: 'POST',
      json: { threadId: thread.id, turnId: turn.id, retryAttempt: turn.attempt, connectionId: connection, effort } })));
  }

  function startDraft(turn, container, chosenThread) {
    const selection = window.getSelection();
    const text = selection && container?.contains(selection.anchorNode) && container.contains(selection.focusNode) ? selection.toString().trim() : '';
    setDraft({ thread: chosenThread.id, turn: turn.id, text: (text || turn.answer).slice(0, 28000), observation: '', kind: 'observation',
      evidence: turn.evidence.map((_, index) => index), sources: turn.evidence, position: turn.position, saveId: crypto.randomUUID() });
    setMessage('');
  }

  function deleteThread() {
    if (!thread || !confirm(t('deleteFollowupConfirm'))) return;
    run(async () => {
      await api(path + '/' + thread.id, { method: 'DELETE' });
      setThreads(current => current.filter(item => item.id !== thread.id));
      newQuestion();
      setMessage('followupDeleted');
    });
  }

  return <aside className="followup-sidebar" id={'followups-' + job.id} aria-label={t('followups')} hidden={!open}>
    <header className="followup-header">
      <h3>{t('followups')}</h3>
      <Button type="button" onClick={onHide}>{t('collapseFollowup')}</Button>
    </header>
    <div className="actions">
      <Button type="button" onClick={newQuestion} disabled={busy}>{t('newFollowup')}</Button>
      {thread && <Button type="button" onClick={deleteThread} disabled={busy || running(latest)}>{t('deleteFollowup')}</Button>}
    </div>
    {threads.length > 0 && <label>{t('followupHistory')}<select value={threadId ?? ''} onChange={event => {
      if (!event.target.value) newQuestion();
      else resetComposer(event.target.value);
    }} disabled={busy}>
      <option value="">{t('newQuestionOption')}</option>
      {threads.map(item => <option key={item.id} value={item.id}>{item.origin.title} · {item.turns[0].question.slice(0, 50)}
        {running(item.turns.at(-1)) ? ' · ' + t('draft.generating') : ''}</option>)}
    </select></label>}
    <div className="followup-scroll" ref={turns}>
    {thread?.turns.map(turn => <Turn key={turn.id} turn={turn} busy={busy} canRetry={Boolean(connection)}
      onStop={() => stop(turn)} onRetry={() => retry(turn)} onContinue={() => input.current?.focus()}
      onDraft={container => {
        startDraft(turn, container, thread);
        requestAnimationFrame(() => turns.current?.querySelector('.note-preview textarea')?.focus());
      }}/>)}
    {draft && <form className="settings-form note-preview" onSubmit={event => {
      event.preventDefault();
      run(async () => {
        await api('jobs/' + job.id + '/followup-note/' + draft.thread, { method: 'POST',
          json: { turnId: draft.turn, text: draft.text, observation: draft.observation, kind: draft.kind, evidence: draft.evidence, saveId: draft.saveId } });
        setDraft(null);
        setMessage('addedToNote');
        onNote();
      });
    }}>
      <h3>{t('saveToMainNote')}</h3>
      <p className="muted">{t('questionPosition', { title: draft.position.title })}</p>
      <label>{t('contentToSave')}<textarea rows={5} value={draft.text} maxLength={28000} required onChange={event => setDraft({ ...draft, text: event.target.value })}/></label>
      {!!draft.sources.length && <fieldset><legend>{t('keptEvidence')}</legend>{draft.sources.map((item, index) =>
        <div className="input-row" key={index}><input type="checkbox" aria-label={t('keepEvidenceN', { index: index + 1 })} checked={draft.evidence.includes(index)}
          onChange={event => setDraft({ ...draft, evidence: event.target.checked ? [...draft.evidence, index] : draft.evidence.filter(value => value !== index) })}/>
        <EvidenceLinks items={[item]}/></div>)}</fieldset>}
      {!draft.evidence.length && <p className="muted">{t('evidencePending')}</p>}
      <label>{t('readerAddition')}<select value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value })}>
        <option value="observation">{t('readerObservation')}</option><option value="idea">{t('transferIdea')}</option>
      </select></label>
      <textarea aria-label={t('additionContent')} rows={2} maxLength={6000} value={draft.observation} onChange={event => setDraft({ ...draft, observation: event.target.value })}/>
      <div className="actions"><Button className="primary" disabled={busy}>{t('confirmSave')}</Button>
        <Button type="button" disabled={busy} onClick={() => setDraft(null)}>{t('cancel')}</Button></div>
    </form>}
    {message && <p role="status" className="message">{t(message)}</p>}
    </div>
    {position && <div className="reading-context">
      <small>{t('currentPosition', { title: t('mode.' + job.mode) + ' · ' + position.title })}</small>
      {(position.component || position.repositoryStep || position.file) && <small>
        {[position.component && t('figure.' + position.component), position.repositoryStep, position.file && (position.file + (position.from ? ' L' + position.from + '–L' + position.to : ''))].filter(Boolean).join(' · ')}
      </small>}
      {position.text && <blockquote tabIndex={0}>{position.text}</blockquote>}
    </div>}
    <form className="settings-form" onSubmit={ask}>
      <label>{t('followupQuestion')}<textarea ref={input} rows={3} value={question} onChange={event => setQuestion(event.target.value)} required maxLength={4000}
        placeholder={t('followupPlaceholder')}/></label>
      <div className="input-row"><ConnectionPicker library={library} value={connection} onChange={setConnection} {...connectionLabels}/>
        <EffortField connection={chosen} catalog={catalog} value={effort} onChange={setEffort} inherit localize label={t('effort')}/></div>
      <div className="actions"><Button className="primary" disabled={!loaded || busy || incomplete || !connection || !position || !question.trim()}>
        {t('sendFollowup')}</Button></div>
    </form>
  </aside>;
}

function Turn({ turn, busy, canRetry, onStop, onRetry, onContinue, onDraft }) {
  const { t } = useLocale();
  const answer = useRef(null);
  const complete = !turn.status || turn.status === 'completed';
  return <details className="followup-turn" id={'followup-turn-' + turn.id} open>
    <DisclosureTrigger>{turn.question}</DisclosureTrigger>
    {turn.model && <p className="muted">{turn.position.title} · {turn.model}</p>}
    {turn.answer && <div ref={answer}><Markdown>{turn.answer}</Markdown></div>}
    {complete ? <>
      <EvidenceCard><EvidenceLinks items={turn.evidence}/></EvidenceCard>
      <EffortInfo entry={turn} localize/>
      <div className="actions">
        <Button type="button" onMouseDown={event => event.preventDefault()} onClick={() => onDraft(answer.current)}>{t('excerptToNote')}</Button>
        <Button type="button" onClick={onContinue}>{t('continueFollowup')}</Button>
      </div>
    </> : <div className="actions">
      <p role="status" className="muted">{running(turn) ? t('draft.generating') : t('draft.incomplete')}</p>
      {running(turn)
        ? <Button type="button" disabled={busy} onClick={onStop}>{t('stopGeneration')}</Button>
        : <Button type="button" disabled={busy || !canRetry} onClick={onRetry}>{t('retryFollowup')}</Button>}
      {turn.error && <p role="alert" className="muted">{turn.error}</p>}
    </div>}
  </details>;
}

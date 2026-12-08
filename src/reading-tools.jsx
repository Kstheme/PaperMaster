import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { EvidenceCard } from './evidence-card.jsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, ExternalLink, GripHorizontal, Maximize2, Minimize2, PanelRight, X } from 'lucide-react';
import { api } from './api.js';
import { Markdown } from './markdown.jsx';
import { useLocale } from './locale.jsx';
import { nextFloatingZ, sourceShortLabel } from './paper-figure.jsx';
import { ConnectionPicker, EffortField, EffortInfo, EvidenceLinks, modelTool, useAction, useToolCatalog, useConnectionChoice } from './workbench-fields.jsx';

const running = turn => turn?.status === 'running';
const WINDOW_STORAGE_KEY = 'papermaster.followup.window';
const CONTEXT_STORAGE_KEY = 'papermaster.followup.contextCollapsed';
const MIN_FLOAT_W = 360;
const MIN_FLOAT_H = 340;
const RESIZE_EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

function defaultFloatingRect() {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const width = Math.min(720, Math.max(460, Math.round(vw * 0.44)));
  const height = Math.min(820, Math.max(440, Math.round(vh * 0.78)));
  const x = Math.max(16, vw - width - 24);
  const y = Math.max(16, Math.round((vh - height) / 2));
  return { x, y, width, height };
}

function clampFloatingRect(rect) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxW = Math.max(MIN_FLOAT_W, vw - 24);
  const maxH = Math.max(MIN_FLOAT_H, vh - 24);
  const width = Math.max(MIN_FLOAT_W, Math.min(maxW, Math.round(Number(rect?.width) || defaultFloatingRect().width)));
  const height = Math.max(MIN_FLOAT_H, Math.min(maxH, Math.round(Number(rect?.height) || defaultFloatingRect().height)));
  const x = Math.max(12, Math.min(Math.max(12, vw - width - 12), Math.round(Number(rect?.x) ?? defaultFloatingRect().x)));
  const y = Math.max(12, Math.min(Math.max(12, vh - height - 12), Math.round(Number(rect?.y) ?? defaultFloatingRect().y)));
  return { x, y, width, height };
}

function loadFloatingWindowState() {
  try {
    const raw = JSON.parse(localStorage.getItem(WINDOW_STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return { rect: clampFloatingRect(raw), maximized: raw.maximized === true };
    }
  } catch { /* Ignore corrupted saved geometry. */ }
  return { rect: defaultFloatingRect(), maximized: false };
}

export function Followups({ job, library, open, floating = false, onToggleFloating, onHide, intent, currentChapter, initialThread, initialTurn, onNote, onError }) {
  const selectedKey = 'papermaster.followup.thread.' + job.id;
  const [threads, setThreads] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [threadId, selectThread] = useState(() => initialThread || localStorage.getItem(selectedKey));
  const [origin, setOrigin] = useState(null);
  const [selectedSourceIds, setSelectedSourceIds] = useState([]);
  const [question, setQuestion] = useState('');
  const [connection, setConnection] = useConnectionChoice(library, job.connectionId);
  const [effort, setEffort] = useState('connection');
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState('');
  const [contextCollapsed, setContextCollapsed] = useState(() => localStorage.getItem(CONTEXT_STORAGE_KEY) === '1');
  const [windowState, setWindowState] = useState(loadFloatingWindowState);
  const [zIndex, setZIndex] = useState(() => nextFloatingZ());
  const [run, busy] = useAction(onError);
  const pending = useRef(null);
  const input = useRef(null);
  const turns = useRef(null);
  const appliedLink = useRef(false);
  const dragRef = useRef(null);
  const resizeRef = useRef(null);
  const chosen = library.connections.find(item => item.id === connection);
  const catalog = useToolCatalog(open ? modelTool(chosen?.provider) : undefined);
  const { t } = useLocale();
  const connectionLabels = { label: t('connection'), placeholder: t('chooseConnection'), localModel: t('localModel') };
  const path = 'jobs/' + job.id + '/followups';
  const allSources = useMemo(() => (job.paperSources?.length ? job.paperSources : job.interaction?.sources || []), [job.paperSources, job.interaction?.sources]);
  const sourceById = useMemo(() => new Map(allSources.map(item => [item.id, item])), [allSources]);
  const multiPaper = (job.references?.length || 0) > 1;
  const canSaveNote = job.mode !== 'compare' && (job.references?.length || 0) === 1;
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
    const { suggestedQuestion, ...nextPosition } = intent.position;
    setOrigin(nextPosition);
    setSelectedSourceIds(Array.isArray(nextPosition.sourceIds) ? nextPosition.sourceIds : []);
    if (suggestedQuestion) setQuestion(suggestedQuestion);
    if (floating) setZIndex(nextFloatingZ());
    input.current?.focus({ preventScroll: true });
  }, [intent]);

  useEffect(() => {
    if (open && floating) setZIndex(nextFloatingZ());
  }, [open, floating]);

  useEffect(() => {
    if (dragRef.current || resizeRef.current) return;
    try {
      localStorage.setItem(WINDOW_STORAGE_KEY, JSON.stringify({ ...windowState.rect, maximized: windowState.maximized }));
    } catch { /* Ignore storage quota errors. */ }
  }, [windowState]);

  function persistWindowState(state) {
    try {
      localStorage.setItem(WINDOW_STORAGE_KEY, JSON.stringify({ ...state.rect, maximized: state.maximized }));
    } catch { /* Ignore storage quota errors. */ }
  }

  useEffect(() => {
    if (!floating) return undefined;
    const onResize = () => setWindowState(current => ({ ...current, rect: clampFloatingRect(current.rect) }));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [floating]);

  function toggleContextCollapsed() {
    setContextCollapsed(current => {
      const next = !current;
      localStorage.setItem(CONTEXT_STORAGE_KEY, next ? '1' : '0');
      return next;
    });
  }

  function focusWindow() {
    setZIndex(nextFloatingZ());
  }

  function toggleMaximized() {
    focusWindow();
    setWindowState(current => ({ ...current, maximized: !current.maximized }));
  }

  function startMove(event) {
    if (!floating || windowState.maximized || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest('button, select, input, textarea, a')) return;
    event.preventDefault();
    focusWindow();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Ignore unsupported pointer capture. */ }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: windowState.rect.x,
      y: windowState.rect.y,
    };
  }

  function onMove(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rawX = Math.round(drag.x + (event.clientX - drag.startX));
    const rawY = Math.round(drag.y + (event.clientY - drag.startY));
    const maxX = Math.max(40, window.innerWidth - 160);
    const maxY = Math.max(40, window.innerHeight - 52);
    setWindowState(current => {
      const x = Math.max(-current.rect.width + 160, Math.min(maxX, rawX));
      const y = Math.max(6, Math.min(maxY, rawY));
      if (x === current.rect.x && y === current.rect.y) return current;
      return { ...current, rect: { ...current.rect, x, y } };
    });
  }

  function endMove(event) {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setWindowState(current => {
        persistWindowState(current);
        return current;
      });
    }
  }

  function startResize(edge, event) {
    if (!floating || windowState.maximized || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    focusWindow();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Ignore unsupported pointer capture. */ }
    resizeRef.current = {
      pointerId: event.pointerId,
      edge,
      startX: event.clientX,
      startY: event.clientY,
      rect: { ...windowState.rect },
    };
  }

  function onResizeMove(event) {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    const { edge, startX, startY, rect } = resize;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let { x, y, width, height } = rect;
    if (edge.includes('e')) {
      width = Math.max(MIN_FLOAT_W, Math.min(vw - x - 8, rect.width + dx));
    }
    if (edge.includes('s')) {
      height = Math.max(MIN_FLOAT_H, Math.min(vh - y - 8, rect.height + dy));
    }
    if (edge.includes('w')) {
      const right = rect.x + rect.width;
      const nextX = Math.max(8, Math.min(right - MIN_FLOAT_W, rect.x + dx));
      x = nextX;
      width = right - nextX;
    }
    if (edge.includes('n')) {
      const bottom = rect.y + rect.height;
      const nextY = Math.max(8, Math.min(bottom - MIN_FLOAT_H, rect.y + dy));
      y = nextY;
      height = bottom - nextY;
    }
    const nextRect = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    setWindowState(current => ({ ...current, rect: nextRect }));
  }

  function endResize(event) {
    if (resizeRef.current?.pointerId === event.pointerId) {
      resizeRef.current = null;
      setWindowState(current => {
        persistWindowState(current);
        return current;
      });
    }
  }

  useEffect(() => {
    if (!thread) return;
    const threadSources = thread.turns.at(-1)?.position?.sourceIds ?? thread.origin?.sourceIds ?? [];
    setSelectedSourceIds(Array.isArray(threadSources) ? threadSources : []);
  }, [thread?.id, thread?.turns?.length]);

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
    setSelectedSourceIds([]);
    input.current?.focus({ preventScroll: true });
  }

  function addLinkedSource(sourceId) {
    if (!sourceId || selectedSourceIds.includes(sourceId) || selectedSourceIds.length >= 6) return;
    setSelectedSourceIds(current => [...current, sourceId]);
  }

  function removeLinkedSource(sourceId) {
    setSelectedSourceIds(current => current.filter(id => id !== sourceId));
  }

  function remember(next) {
    setThreads(items => [next, ...items.filter(item => item.id !== next.id)]);
  }

  function ask(event) {
    event.preventDefault();
    const text = question.trim();
    if (!loaded || busy || !text || !position || incomplete) return;
    const sourceKey = selectedSourceIds.join(',');
    if (pending.current?.question !== text || pending.current?.selected !== threadId || pending.current?.sourceKey !== sourceKey) {
      pending.current = { question: text, selected: threadId, sourceKey, threadId: threadId || crypto.randomUUID(), turnId: crypto.randomUUID() };
    }
    const attempt = pending.current;
    const { selected, sourceKey: _key, ...request } = attempt;
    const nextPosition = selectedSourceIds.length ? { ...position, sourceIds: selectedSourceIds } : position;
    run(async () => {
      const next = await api(path + '?background=1', {
        method: 'POST',
        json: { ...request, position: nextPosition, sourceIds: selectedSourceIds, connectionId: connection, effort },
      });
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

  const positionTitle = position ? t('currentPosition', { title: t('mode.' + job.mode) + ' · ' + position.title }) : '';
  const selectedSourcesList = selectedSourceIds.map(sid => sourceById.get(sid)).filter(Boolean);
  const floatingStyle = floating
    ? windowState.maximized
      ? { left: 16, top: 16, width: 'calc(100vw - 32px)', height: 'calc(100dvh - 32px)', zIndex }
      : { left: windowState.rect.x, top: windowState.rect.y, width: windowState.rect.width, height: windowState.rect.height, zIndex }
    : undefined;

  const panel = <aside
    className={'followup-sidebar' + (floating ? ' followup-floating' : '') + (floating && windowState.maximized ? ' is-maximized' : '')}
    id={'followups-' + job.id}
    aria-label={t('followups')}
    hidden={!floating && !open}
    style={floatingStyle}
    onPointerDown={floating ? focusWindow : undefined}>
    <header className={'followup-header' + (floating ? ' followup-floating-header' : '')}
      onPointerDown={floating ? startMove : undefined}
      onPointerMove={floating ? onMove : undefined}
      onPointerUp={floating ? endMove : undefined}
      onPointerCancel={floating ? endMove : undefined}
      onDoubleClick={floating ? event => {
        if (event.target instanceof Element && event.target.closest('button')) return;
        toggleMaximized();
      } : undefined}>
      <div className="followup-header-title">
        {floating && <GripHorizontal size={15} className="floating-figure-grip" aria-hidden="true"/>}
        <h3>{t('followups')}</h3>
      </div>
      <div className="followup-header-actions">
        {floating ? <>
          <Button type="button" className="followup-icon-btn" onClick={toggleMaximized}
            aria-label={windowState.maximized ? t('restoreWindow') : t('maximizeWindow')}
            title={windowState.maximized ? t('restoreWindow') : t('maximizeWindow')}>
            {windowState.maximized ? <Minimize2 size={14} aria-hidden="true"/> : <Maximize2 size={14} aria-hidden="true"/>}
          </Button>
          {onToggleFloating && <Button type="button" className="followup-icon-btn" onClick={() => onToggleFloating(false)}
            title={t('dockFollowup')}>
            <PanelRight size={14} aria-hidden="true"/>{t('dockFollowup')}
          </Button>}
          <Button type="button" className="followup-icon-btn" onClick={onHide} aria-label={t('close')} title={t('close')}>
            <X size={14} aria-hidden="true"/>
          </Button>
        </> : <>
          {onToggleFloating && <Button type="button" className="followup-icon-btn" onClick={() => onToggleFloating(true)}
            title={t('popoutFollowup')}>
            <ExternalLink size={14} aria-hidden="true"/>{t('popoutFollowup')}
          </Button>}
          <Button type="button" onClick={onHide}>{t('collapseFollowup')}</Button>
        </>}
      </div>
    </header>
    <div className="followup-toolbar">
      <div className="actions">
        <Button type="button" onClick={newQuestion} disabled={busy}>{t('newFollowup')}</Button>
        {thread && <Button type="button" onClick={deleteThread} disabled={busy || running(latest)}>{t('deleteFollowup')}</Button>}
      </div>
      {threads.length > 0 && <label className="followup-history-field"><span>{t('followupHistory')}</span><select value={threadId ?? ''} onChange={event => {
        if (!event.target.value) newQuestion();
        else resetComposer(event.target.value);
      }} disabled={busy}>
        <option value="">{t('newQuestionOption')}</option>
        {threads.map(item => <option key={item.id} value={item.id}>{item.origin.title} · {item.turns[0].question.slice(0, 50)}
          {running(item.turns.at(-1)) ? ' · ' + t('draft.generating') : ''}</option>)}
      </select></label>}
    </div>
    <div className="followup-scroll" ref={turns}>
    {thread?.turns.map(turn => <Turn key={turn.id} turn={turn} busy={busy} canRetry={Boolean(connection)}
      canSaveNote={canSaveNote} sourceById={sourceById} multiPaper={multiPaper}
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
    {position && (
      <div className={'reading-context' + (contextCollapsed ? ' is-collapsed' : '')}>
        <div className="reading-context-header">
          <small className="reading-context-title" title={positionTitle}>{positionTitle}</small>
          <div className="reading-context-bar-right">
            {contextCollapsed && selectedSourcesList.length > 0 && (
              <span className="reading-context-summary-chips">
                {selectedSourcesList.slice(0, 2).map(source => (
                  <span key={source.id} className="followup-source-chip followup-source-chip-mini">
                    {sourceShortLabel(source, t, multiPaper)}
                  </span>
                ))}
                {selectedSourcesList.length > 2 && (
                  <span className="followup-source-chip followup-source-chip-mini">+{selectedSourcesList.length - 2}</span>
                )}
              </span>
            )}
            <button type="button" className="reading-context-toggle"
              aria-expanded={!contextCollapsed}
              onClick={toggleContextCollapsed}>
              {contextCollapsed ? <ChevronUp size={13} aria-hidden="true"/> : <ChevronDown size={13} aria-hidden="true"/>}
              <span>{contextCollapsed ? t('expandContext') : t('collapseContext')}</span>
            </button>
          </div>
        </div>
        {!contextCollapsed && <>
          {(position.component || position.repositoryStep || position.file) && <small>
            {[position.component && t('figure.' + position.component), position.repositoryStep, position.file && (position.file + (position.from ? ' L' + position.from + '–L' + position.to : ''))].filter(Boolean).join(' · ')}
          </small>}
          {allSources.length > 0 && (
            <div className="followup-sources">
              {selectedSourceIds.length > 0 && (
                <div className="followup-source-chips" role="list" aria-label={t('linkedSourcesLabel')}>
                  {selectedSourceIds.map(sid => {
                    const source = sourceById.get(sid);
                    if (!source) return null;
                    const label = sourceShortLabel(source, t, multiPaper);
                    return (
                      <span key={sid} className="followup-source-chip" role="listitem">
                        <span>{label} (p.{source.page})</span>
                        <button type="button" className="followup-source-remove" disabled={busy}
                          aria-label={t('removeRelatedSource', { label })}
                          onClick={() => removeLinkedSource(sid)}>
                          <X size={12} aria-hidden="true"/>
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
              {selectedSourceIds.length >= 2 && (
                <small className="followup-cross-badge">{t('crossSourceBadge', { count: selectedSourceIds.length })}</small>
              )}
              {selectedSourceIds.length < 6 && allSources.some(item => !selectedSourceIds.includes(item.id)) && (
                <select className="followup-source-add" aria-label={t('addRelatedSource')} value="" disabled={busy}
                  onChange={event => { addLinkedSource(event.target.value); }}>
                  <option value="">{t('addRelatedSource')}</option>
                  {allSources.filter(item => !selectedSourceIds.includes(item.id)).map(item => (
                    <option key={item.id} value={item.id}>
                      {sourceShortLabel(item, t, multiPaper)} (p.{item.page}) · {item.caption.slice(0, 48)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {position.text && <blockquote tabIndex={0}>{position.text}</blockquote>}
        </>}
      </div>
    )}
    <form className="settings-form followup-composer" onSubmit={ask}>
      <label>{t('followupQuestion')}<textarea ref={input} rows={floating ? 2 : 3} value={question} onChange={event => setQuestion(event.target.value)} required maxLength={4000}
        placeholder={selectedSourceIds.length > 0 ? t('crossSourcePlaceholder') : t('followupPlaceholder')}/></label>
      <div className="followup-composer-footer">
        <div className="input-row"><ConnectionPicker library={library} value={connection} onChange={setConnection} {...connectionLabels}/>
          <EffortField connection={chosen} catalog={catalog} value={effort} onChange={setEffort} inherit localize label={t('effort')}/></div>
        <div className="actions"><Button className="primary" disabled={!loaded || busy || incomplete || !connection || !position || !question.trim()}>
          {t('sendFollowup')}</Button></div>
      </div>
    </form>
    {floating && !windowState.maximized && RESIZE_EDGES.map(edge => (
      <div key={edge}
        className={'followup-resize-handle followup-resize-' + edge}
        role="separator"
        aria-label={t('resizeWindow')}
        onPointerDown={event => startResize(edge, event)}
        onPointerMove={onResizeMove}
        onPointerUp={endResize}
        onPointerCancel={endResize}/>
    ))}
  </aside>;

  if (floating) {
    if (!open) return null;
    return createPortal(panel, document.body);
  }
  return panel;
}

function Turn({ turn, busy, canRetry, canSaveNote = true, sourceById, multiPaper = false, onStop, onRetry, onContinue, onDraft }) {
  const { t } = useLocale();
  const answer = useRef(null);
  const complete = !turn.status || turn.status === 'completed';
  const linkedSources = (turn.position?.sourceIds || []).map(id => sourceById?.get(id)).filter(Boolean);
  return <details className="followup-turn" id={'followup-turn-' + turn.id} open>
    <DisclosureTrigger>{turn.question}</DisclosureTrigger>
    {turn.model && <p className="muted">{turn.position.title} · {turn.model}</p>}
    {linkedSources.length > 0 && (
      <div className="followup-source-chips followup-turn-sources">
        {linkedSources.map(source => (
          <span key={source.id} className="followup-source-chip">{sourceShortLabel(source, t, multiPaper)} (p.{source.page})</span>
        ))}
      </div>
    )}
    {turn.answer && <div ref={answer}><Markdown>{turn.answer}</Markdown></div>}
    {complete ? <>
      <EvidenceCard><EvidenceLinks items={turn.evidence}/></EvidenceCard>
      <EffortInfo entry={turn} localize/>
      <div className="actions">
        {canSaveNote && <Button type="button" onMouseDown={event => event.preventDefault()} onClick={() => onDraft(answer.current)}>{t('excerptToNote')}</Button>}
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

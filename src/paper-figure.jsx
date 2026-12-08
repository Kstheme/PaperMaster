import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import {
  BookmarkPlus, FileText, GitCompareArrows, GripHorizontal,
  Image as ImageIcon, Maximize2, MessageSquarePlus, Minus, Plus, RotateCcw, Table2, X,
} from 'lucide-react';
import { api } from './api.js';
import { DisclosureTrigger } from './disclosure-trigger.jsx';
import { useLocale } from './locale.jsx';

let floatingWindowZ = 60;
export function nextFloatingZ() {
  floatingWindowZ += 1;
  return floatingWindowZ;
}

export function sourceShortLabel(source, t, multiPaper = false) {
  const kind = source.type === 'table' ? t('sourceTable') : t('sourceFigure');
  const base = `${kind} ${source.number}`;
  if (multiPaper && source.paperTitle) {
    const shortPaper = source.paperTitle.length > 22 ? source.paperTitle.slice(0, 22) + '…' : source.paperTitle;
    return `${shortPaper} · ${base}`;
  }
  return base;
}

function useSourceAsset(jobId, source, viewMode, onCropFallback) {
  const [cropState, setCropState] = useState({ status: 'loading', url: null });
  const [pageState, setPageState] = useState({ status: 'idle', url: null });

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl;
    setCropState({ status: 'loading', url: null });
    api(`jobs/${jobId}/asset/${encodeURIComponent(source.id)}`, { blob: true, signal: controller.signal }).then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setCropState({ status: 'ready', url: objectUrl });
    }).catch(() => {
      if (controller.signal.aborted) return;
      setCropState({ status: 'failed', url: null });
      onCropFallback?.();
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [jobId, source.id]);

  useEffect(() => {
    if (viewMode !== 'page' || !source.paperId || !source.versionId) return undefined;
    if (pageState.status === 'ready') return undefined;
    const controller = new AbortController();
    let objectUrl;
    setPageState({ status: 'loading', url: null });
    api(`papers/${source.paperId}/pdf-page/${source.versionId}?page=${source.page}`, { blob: true, signal: controller.signal }).then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setPageState({ status: 'ready', url: objectUrl });
    }).catch(() => {
      if (!controller.signal.aborted) setPageState({ status: 'failed', url: null });
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [viewMode, source.paperId, source.versionId, source.page]);

  return { cropState, pageState, activeState: viewMode === 'page' ? pageState : cropState };
}

function useSelectableText(containerRef) {
  const [selection, setSelection] = useState(null);

  useEffect(() => {
    const update = () => {
      const root = containerRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.isCollapsed || !sel.rangeCount) {
        setSelection(current => (current ? null : current));
        return;
      }
      const range = sel.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
        setSelection(current => (current ? null : current));
        return;
      }
      const text = sel.toString().trim();
      if (!text || text.length > 4000) {
        setSelection(current => (current ? null : current));
        return;
      }
      const rect = range.getBoundingClientRect();
      if (!rect || (!rect.width && !rect.height)) return;
      const toolbarWidth = 220;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - toolbarWidth - 8));
      const top = rect.top > 48 ? rect.top - 40 : Math.min(rect.bottom + 8, window.innerHeight - 44);
      setSelection(current => (current && current.text === text && Math.abs(current.top - top) < 2 && Math.abs(current.left - left) < 2
        ? current : { text, top, left }));
    };
    const onPointerUp = event => {
      if (event.target instanceof Element && event.target.closest('.figure-selection-toolbar')) return;
      update();
    };
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('keyup', update);
    document.addEventListener('selectionchange', update);
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('keyup', update);
      document.removeEventListener('selectionchange', update);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [containerRef]);

  const clear = () => {
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  };

  return [selection, clear];
}

function defaultFigureExcerpt(source, note) {
  return [
    note?.summary,
    ...(note?.keyPoints?.length ? [note.keyPoints.map(point => '- ' + point).join('\n')] : []),
    !note?.summary && source.caption,
  ].filter(Boolean).join('\n\n').slice(0, 12_000);
}

function FigureNoteForm({ jobId, sectionKey, source, initialText, onSaved, onCancel }) {
  const { t } = useLocale();
  const [text, setText] = useState(initialText);
  const [kind, setKind] = useState('observation');
  const [observation, setObservation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saveIdRef = useRef(crypto.randomUUID());

  useEffect(() => {
    setText(initialText);
    saveIdRef.current = crypto.randomUUID();
  }, [initialText]);

  async function submit(event) {
    event.preventDefault();
    if (busy || !text.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api(`jobs/${jobId}/figure-note`, {
        method: 'POST',
        json: { sourceId: source.id, section: sectionKey, text: text.trim(), observation: observation.trim(), kind, saveId: saveIdRef.current },
      });
      onSaved?.();
    } catch (err) {
      setError(err.message || t('figureNoteSaveFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="figure-note-form" onSubmit={submit}>
      <div className="figure-note-form-head">
        <strong>{t('saveFigureToNote')}</strong>
        <Button type="button" className="paper-figure-btn" onClick={onCancel} disabled={busy}>{t('cancel')}</Button>
      </div>
      <label>{t('contentToSave')}
        <textarea rows={3} value={text} maxLength={12_000} required onChange={event => setText(event.target.value)}/>
      </label>
      <label>{t('readerAddition')}
        <select value={kind} onChange={event => setKind(event.target.value)}>
          <option value="observation">{t('readerObservation')}</option>
          <option value="idea">{t('transferIdea')}</option>
        </select>
      </label>
      <textarea aria-label={t('additionContent')} rows={2} maxLength={6000} value={observation}
        placeholder={t('figureObservationPlaceholder')}
        onChange={event => setObservation(event.target.value)}/>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <Button className="primary" disabled={busy || !text.trim()}>{t('confirmSave')}</Button>
        <Button type="button" disabled={busy} onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </form>
  );
}

function SelectionToolbar({ selection, canAppendNote, onNoteSelection, onAskSelection }) {
  const { t } = useLocale();
  if (!selection) return null;
  return createPortal(
    <div className="figure-selection-toolbar" role="toolbar" aria-label={t('figureSelectionActions')}
      style={{ top: selection.top, left: selection.left }}
      onPointerDown={event => event.preventDefault()}>
      {canAppendNote && (
        <Button type="button" className="paper-figure-btn" onClick={() => onNoteSelection(selection.text)}>
          <BookmarkPlus size={13} aria-hidden="true"/>{t('addSelectionToNote')}
        </Button>
      )}
      {onAskSelection && (
        <Button type="button" className="paper-figure-btn" onClick={() => onAskSelection(selection.text)}>
          <MessageSquarePlus size={13} aria-hidden="true"/>{t('askSelection')}
        </Button>
      )}
    </div>,
    document.body,
  );
}

export function PaperFigureCard({
  jobId, sectionKey, source, note, multiPaper = false,
  canAppendNote = false, isFloating = false, onFloat, onAsk, onNote,
}) {
  const { t } = useLocale();
  const [viewMode, setViewMode] = useState('crop');
  const [noteDraft, setNoteDraft] = useState(null);
  const [savedNotice, setSavedNotice] = useState('');
  const selectableRef = useRef(null);
  const [selection, clearSelection] = useSelectableText(selectableRef);
  const { cropState, activeState } = useSourceAsset(jobId, source, viewMode, () => setViewMode('page'));

  const kind = source.type === 'table' ? t('sourceTable') : t('sourceFigure');
  const titleLabel = t('paperFigureTitle', { kind, number: source.number, page: source.page });
  const Icon = source.type === 'table' ? Table2 : ImageIcon;
  const canSwitchPage = Boolean(source.paperId && source.versionId);

  function toggleView() {
    setViewMode(current => (current === 'crop' ? 'page' : 'crop'));
  }

  function openNoteComposer(initialText) {
    setSavedNotice('');
    setNoteDraft(initialText ?? defaultFigureExcerpt(source, note));
    clearSelection();
  }

  return (
    <figure className={'paper-figure-card' + (isFloating ? ' paper-figure-floating-active' : '')}
      data-paper-source={source.id} data-source-type={source.type}>
      <header className="paper-figure-header">
        <div className="paper-figure-meta">
          <span className="paper-figure-badge"><Icon size={14} aria-hidden="true"/>{titleLabel}</span>
          {multiPaper && source.paperTitle && <span className="paper-figure-paper" title={source.paperTitle}>{source.paperTitle}</span>}
        </div>
        <div className="paper-figure-actions">
          {canSwitchPage && (
            <Button type="button" className="paper-figure-btn" onClick={toggleView}
              disabled={viewMode === 'page' && cropState.status === 'failed'}
              title={viewMode === 'crop' ? t('viewFullPdfPage', { page: source.page }) : t('viewCroppedFigure')}>
              <FileText size={13} aria-hidden="true"/>
              {viewMode === 'crop' ? t('fullPageShort') : t('croppedShort')}
            </Button>
          )}
          <Button type="button" className="paper-figure-btn"
            aria-pressed={isFloating}
            onClick={() => onFloat?.(source, note, viewMode)}
            aria-label={t('zoomFigure')}>
            <Maximize2 size={13} aria-hidden="true"/>{isFloating ? t('floatingActiveShort') : t('zoomShort')}
          </Button>
          {canAppendNote && (
            <Button type="button" className="paper-figure-btn" onClick={() => openNoteComposer()}
              aria-expanded={noteDraft !== null}>
              <BookmarkPlus size={13} aria-hidden="true"/>{t('noteShort')}
            </Button>
          )}
          {onAsk && (
            <Button type="button" className="paper-figure-btn paper-figure-ask" onClick={() => onAsk(source, note)}>
              <MessageSquarePlus size={13} aria-hidden="true"/>{source.type === 'table' ? t('askThisTable') : t('askThisFigure')}
            </Button>
          )}
        </div>
      </header>

      <div className="paper-figure-media">
        {activeState.url ? (
          <button type="button" className="paper-figure-image-trigger"
            onClick={() => onFloat?.(source, note, viewMode)}
            aria-label={t('zoomFigure')}>
            <img src={activeState.url} alt={`${titleLabel}: ${source.caption}`} loading="lazy"/>
          </button>
        ) : (
          <p className="muted paper-figure-status" role="status">
            {activeState.status === 'failed' ? t('figureUnavailable') : t('loadingLocalFigure')}
          </p>
        )}
      </div>

      <div className="paper-figure-selectable" ref={selectableRef}>
        {note && (
          <figcaption className="paper-figure-note">
            <p className="paper-figure-summary">{note.summary}</p>
            {!!note.keyPoints?.length && (
              <ul className="paper-figure-points">
                {note.keyPoints.map((point, index) => <li key={index}>{point}</li>)}
              </ul>
            )}
          </figcaption>
        )}

        {source.caption && (
          <details className="paper-figure-caption">
            <DisclosureTrigger>{t('originalCaption')}</DisclosureTrigger>
            <p>{source.caption}</p>
          </details>
        )}
      </div>

      {savedNotice && <p className="paper-figure-saved" role="status">{savedNotice}</p>}

      {noteDraft !== null && canAppendNote && (
        <FigureNoteForm jobId={jobId} sectionKey={sectionKey} source={source} initialText={noteDraft}
          onCancel={() => setNoteDraft(null)}
          onSaved={() => {
            setNoteDraft(null);
            setSavedNotice(t('addedToNote'));
            onNote?.();
          }}/>
      )}

      <SelectionToolbar selection={selection} canAppendNote={canAppendNote}
        onNoteSelection={text => openNoteComposer(text)}
        onAskSelection={onAsk && (text => { clearSelection(); onAsk(source, note, text); })}/>
    </figure>
  );
}

export function FloatingFigureWindow({
  jobId, win, source, note, multiPaper = false, canAppendNote = false,
  floatedCount = 1, onFocus, onUpdate, onClose, onAsk, onCompareFloated, onNote,
}) {
  const { t } = useLocale();
  const [viewMode, setViewMode] = useState(win.initialView || 'crop');
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = useState({ w: 0, h: 0 });
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [draggingStage, setDraggingStage] = useState(false);
  const [noteDraft, setNoteDraft] = useState(null);
  const [savedNotice, setSavedNotice] = useState('');
  const dragRef = useRef(null);
  const resizeRef = useRef(null);
  const panRef = useRef(null);
  const stageRef = useRef(null);
  const selectableRef = useRef(null);
  const [selection, clearSelection] = useSelectableText(selectableRef);
  const { cropState, activeState } = useSourceAsset(jobId, source, viewMode, () => setViewMode('page'));

  useEffect(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
    setNaturalSize({ w: 0, h: 0 });
  }, [viewMode]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const measure = () => setStageSize({ w: stage.clientWidth, h: stage.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    const onWheel = event => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.15 : 0.87;
      setScale(current => Math.max(0.5, Math.min(4, Number((current * factor).toFixed(3)))));
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      observer.disconnect();
      stage.removeEventListener('wheel', onWheel);
    };
  }, []);

  const imageStyle = (() => {
    const pad = 20;
    const availW = Math.max(120, stageSize.w - pad);
    const availH = Math.max(120, stageSize.h - pad);
    if (!naturalSize.w || !naturalSize.h) {
      return { maxWidth: '100%', maxHeight: '100%', transform: `translate(${pan.x}px, ${pan.y}px)` };
    }
    const fitRatio = Math.min(availW / naturalSize.w, availH / naturalSize.h);
    const width = Math.max(60, Math.round(naturalSize.w * fitRatio * scale));
    const height = Math.max(60, Math.round(naturalSize.h * fitRatio * scale));
    return { width: width + 'px', height: height + 'px', transform: `translate(${pan.x}px, ${pan.y}px)` };
  })();

  const kind = source.type === 'table' ? t('sourceTable') : t('sourceFigure');
  const titleLabel = t('paperFigureTitle', { kind, number: source.number, page: source.page });
  const canSwitchPage = Boolean(source.paperId && source.versionId);

  function startMove(event) {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest('button, select, input, textarea, a')) return;
    event.preventDefault();
    onFocus(win.sourceId);
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: win.x, y: win.y };
  }

  function onMove(event) {
    if (!dragRef.current || dragRef.current.pointerId !== event.pointerId) return;
    const dx = event.clientX - dragRef.current.startX;
    const dy = event.clientY - dragRef.current.startY;
    const maxX = Math.max(40, window.innerWidth - 140);
    const maxY = Math.max(40, window.innerHeight - 52);
    const nextX = Math.max(-win.width + 140, Math.min(maxX, dragRef.current.x + dx));
    const nextY = Math.max(4, Math.min(maxY, dragRef.current.y + dy));
    onUpdate(win.sourceId, { x: nextX, y: nextY });
  }

  function endMove(event) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  function startResize(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onFocus(win.sourceId);
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, width: win.width, height: win.height };
  }

  function onResize(event) {
    if (!resizeRef.current || resizeRef.current.pointerId !== event.pointerId) return;
    const width = Math.max(340, Math.min(window.innerWidth * 0.92, resizeRef.current.width + (event.clientX - resizeRef.current.startX)));
    const height = Math.max(280, Math.min(window.innerHeight * 0.9, resizeRef.current.height + (event.clientY - resizeRef.current.startY)));
    onUpdate(win.sourceId, { width, height });
  }

  function endResize(event) {
    if (resizeRef.current?.pointerId === event.pointerId) resizeRef.current = null;
  }

  function startPan(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    onFocus(win.sourceId);
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: pan.x, y: pan.y };
    setDraggingStage(true);
  }

  function onPan(event) {
    if (!panRef.current || panRef.current.pointerId !== event.pointerId) return;
    setPan({
      x: panRef.current.x + (event.clientX - panRef.current.startX),
      y: panRef.current.y + (event.clientY - panRef.current.startY),
    });
  }

  function endPan(event) {
    if (panRef.current?.pointerId === event.pointerId) {
      panRef.current = null;
      setDraggingStage(false);
    }
  }

  function adjustZoom(delta) {
    setScale(current => Math.max(0.5, Math.min(4, Number((current + delta).toFixed(2)))));
  }

  function resetTransform() {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }

  function openNoteComposer(initialText) {
    setSavedNotice('');
    setNoteDraft(initialText ?? defaultFigureExcerpt(source, note));
    clearSelection();
  }

  return createPortal(
    <section className="floating-figure-window" role="region" aria-label={titleLabel}
      style={{ left: win.x, top: win.y, width: win.width, height: win.height, zIndex: win.zIndex }}
      onPointerDown={() => onFocus(win.sourceId)}>
      <header className="floating-figure-header" onPointerDown={startMove} onPointerMove={onMove} onPointerUp={endMove} onPointerCancel={endMove}>
        <div className="floating-figure-title">
          <GripHorizontal size={15} className="floating-figure-grip" aria-hidden="true"/>
          <strong>{titleLabel}</strong>
          {multiPaper && source.paperTitle && <span className="floating-figure-paper" title={source.paperTitle}>{source.paperTitle}</span>}
        </div>
        <div className="floating-figure-controls">
          <div className="floating-zoom-group" role="group" aria-label={t('zoomControls')}>
            <Button type="button" className="paper-figure-btn" onClick={() => adjustZoom(-0.25)} aria-label={t('zoomOut')}>
              <Minus size={13} aria-hidden="true"/>
            </Button>
            <Button type="button" className="paper-figure-btn floating-zoom-readout" onClick={resetTransform} title={t('resetZoom')}>
              {Math.round(scale * 100)}%
            </Button>
            <Button type="button" className="paper-figure-btn" onClick={() => adjustZoom(0.25)} aria-label={t('zoomIn')}>
              <Plus size={13} aria-hidden="true"/>
            </Button>
            {(scale !== 1 || pan.x !== 0 || pan.y !== 0) && (
              <Button type="button" className="paper-figure-btn" onClick={resetTransform} aria-label={t('resetZoom')}>
                <RotateCcw size={12} aria-hidden="true"/>
              </Button>
            )}
          </div>
          {canSwitchPage && (
            <Button type="button" className="paper-figure-btn"
              onClick={() => setViewMode(current => (current === 'crop' ? 'page' : 'crop'))}
              disabled={viewMode === 'page' && cropState.status === 'failed'}>
              <FileText size={13} aria-hidden="true"/>
              {viewMode === 'crop' ? t('fullPageShort') : t('croppedShort')}
            </Button>
          )}
          {canAppendNote && (
            <Button type="button" className="paper-figure-btn" onClick={() => openNoteComposer()}>
              <BookmarkPlus size={13} aria-hidden="true"/>{t('noteShort')}
            </Button>
          )}
          {onAsk && (
            <Button type="button" className="paper-figure-btn paper-figure-ask" onClick={() => onAsk(source, note)}>
              <MessageSquarePlus size={13} aria-hidden="true"/>{source.type === 'table' ? t('askThisTable') : t('askThisFigure')}
            </Button>
          )}
          {floatedCount >= 2 && onCompareFloated && (
            <Button type="button" className="paper-figure-btn paper-figure-ask" onClick={onCompareFloated}>
              <GitCompareArrows size={13} aria-hidden="true"/>{t('compareFloated', { count: floatedCount })}
            </Button>
          )}
          <Button type="button" className="paper-figure-btn" onClick={() => onClose(win.sourceId)} aria-label={t('close')}>
            <X size={14} aria-hidden="true"/>
          </Button>
        </div>
      </header>

      <div ref={stageRef}
        className={'floating-figure-stage' + (draggingStage ? ' is-panning' : '')}
        onPointerDown={startPan} onPointerMove={onPan} onPointerUp={endPan} onPointerCancel={endPan}
        onDoubleClick={resetTransform}
        title={t('figurePanZoomHint')}>
        {activeState.url ? (
          <img src={activeState.url} alt={`${titleLabel}: ${source.caption}`} draggable={false}
            onLoad={event => setNaturalSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })}
            style={imageStyle}/>
        ) : (
          <p className="muted" role="status">
            {activeState.status === 'failed' ? t('figureUnavailable') : t('loadingLocalFigure')}
          </p>
        )}
      </div>

      {(note?.summary || note?.keyPoints?.length || source.caption || savedNotice || noteDraft !== null) && (
        <div className="floating-figure-footer">
          <div className="paper-figure-selectable" ref={selectableRef}>
            {note?.summary && <p className="floating-figure-summary">{note.summary}</p>}
            {!!note?.keyPoints?.length && (
              <ul className="paper-figure-points">
                {note.keyPoints.map((point, index) => <li key={index}>{point}</li>)}
              </ul>
            )}
            {source.caption && (
              <details className="paper-figure-caption">
                <DisclosureTrigger>{t('originalCaption')}</DisclosureTrigger>
                <p>{source.caption}</p>
              </details>
            )}
          </div>
          {savedNotice && <p className="paper-figure-saved" role="status">{savedNotice}</p>}
          {noteDraft !== null && canAppendNote && (
            <FigureNoteForm jobId={jobId} sectionKey={win.sectionKey} source={source} initialText={noteDraft}
              onCancel={() => setNoteDraft(null)}
              onSaved={() => {
                setNoteDraft(null);
                setSavedNotice(t('addedToNote'));
                onNote?.();
              }}/>
          )}
        </div>
      )}

      <div className="floating-figure-resize" role="separator" aria-label={t('resizeWindow')}
        onPointerDown={startResize} onPointerMove={onResize} onPointerUp={endResize} onPointerCancel={endResize}/>

      <SelectionToolbar selection={selection} canAppendNote={canAppendNote}
        onNoteSelection={text => openNoteComposer(text)}
        onAskSelection={onAsk && (text => { clearSelection(); onAsk(source, note, text); })}/>
    </section>,
    document.body,
  );
}

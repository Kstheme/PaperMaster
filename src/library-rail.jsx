import { Button } from '@animate-ui/react/primitives/buttons/button';
import React, { useState, useRef, useLayoutEffect } from 'react';
import { ChevronDown, FileText, PanelLeftClose, Search } from 'lucide-react';
import { useLocale } from './locale.jsx';

export function LibraryRail({ library, query, setQuery, foundPapers, selected, select, onCollapse }) {
  const { t } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const rail = useRef(null);
  const [width, setWidth] = useState(null);
  const start = useRef(null);
  const clamp = value => Math.max(184, Math.min(360, value));
  useLayoutEffect(() => {
    const workspace = rail.current.parentElement;
    if (width !== null) workspace.style.setProperty('--library-width', width + 'px');
    return () => workspace.style.removeProperty('--library-width');
  }, [width]);
  return <aside ref={rail} className="rail" aria-labelledby="library-label">
      <div className="rail-content">
        <div className="rail-heading" id="library-label">
          <span>{t('library')} · {library.papers.length}</span>
          <div className="rail-heading-actions">
            {onCollapse && (
              <Button className="library-collapse-desktop" type="button" aria-label={t('hideLibrary')} title={t('hideLibrary')}
                onClick={onCollapse}><PanelLeftClose size={16} aria-hidden="true"/></Button>
            )}
            <Button className="library-disclosure" type="button" aria-label={t('paperLibraryNav')} aria-controls="library-list"
              aria-expanded={expanded} onClick={() => setExpanded(value => !value)}><ChevronDown size={16} aria-hidden="true"/></Button>
          </div>
        </div>
        <div id="library-list" data-expanded={expanded}>
        <div className="library-search-field"><Search size={16} aria-hidden="true"/>
          <input className="library-search" aria-label={t('searchLibrary')} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('searchPlaceholder')}/>
        </div>
        <nav aria-label={t('paperLibraryNav')}>{foundPapers.map(item => <Button key={item.id} title={item.title} aria-current={item.id === selected ? 'page' : undefined} onClick={() => select(item.id)}>
          <FileText size={15}/><span>{item.title}</span></Button>)}</nav>
        {query.trim() && !foundPapers.length && <p className="rail-empty muted">{t('noMatch')}</p>}
        </div>
      </div>
      <div className="rail-splitter" tabIndex={0} role="separator" aria-orientation="vertical"
        aria-label={t('libraryWidth')} aria-controls="library-list" aria-valuemin={184} aria-valuemax={360}
        aria-valuenow={width ?? 224}
        onKeyDown={event => {
          const current = rail.current.offsetWidth;
          const next = { ArrowLeft: current - 16, ArrowRight: current + 16, Home: 184, End: 360 }[event.key];
          if (next !== undefined) { event.preventDefault(); setWidth(clamp(next)); }
        }}
        onPointerDown={event => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          start.current = { x: event.clientX, width: rail.current.offsetWidth };
        }}
        onPointerMove={event => { if (start.current) setWidth(clamp(start.current.width + event.clientX - start.current.x)); }}
        onLostPointerCapture={() => { start.current = null; }}
        onDoubleClick={() => setWidth(null)}/>
    </aside>;
}

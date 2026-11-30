import React, { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { readerEvidenceHref } from '../server/evidence.js';
import { useLocale } from './locale.jsx';

export function EvidenceCard({ label, children, onOpen }) {
  const { t } = useLocale();
  const dialog = useRef(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  const heading = label || t('cardEvidence');
  return <>
    <button className="evidence-trigger" type="button" aria-haspopup="dialog" onClick={() => {
      onOpen?.();
      setOpen(true);
      dialog.current.showModal();
    }}>{heading}</button>
    {createPortal(<dialog className="evidence-dialog" ref={dialog} aria-labelledby={title} onClose={() => setOpen(false)}>
      {open && <>
        <header><h3 id={title}>{heading}</h3><button type="button" autoFocus onClick={() => dialog.current.close()}>{t('close')}</button></header>
        {children}
      </>}
    </dialog>, document.body)}
  </>;
}

export function EvidenceLinks({ items = [], implementation = false }) {
  const { t } = useLocale();
  const located = items.map(source => ({ source, href: readerEvidenceHref(source) })).filter(item => item.href);
  const missingCode = (implementation || items.some(item => item?.kind === 'code')) &&
    !located.some(({ source }) => source.kind === 'code');
  const missingPaper = items.some(item => item?.kind === 'paper' && !readerEvidenceHref(item)) ||
    (!located.length && !missingCode);
  return <>
    {located.length > 0 && <ul className="evidence-links">{located.map(({ source, href }, index) =>
      <li key={href + index}><a href={href} target="_blank" rel="noreferrer">
        {source.kind === 'code' ? source.file + ' · L' + source.from + (source.to > source.from ? '–L' + source.to : '') + ' · ' + source.commit
          : [source.title, source.version || source.versionId].filter(Boolean).join(' · ') + t('pageSuffix', { page: source.page })}
      </a>{source.label && <span> · {source.label}</span>}{source.quote && <blockquote>{source.quote}</blockquote>}</li>)}</ul>}
    {missingCode && <p className="muted">{t('implementationMissing')}</p>}
    {missingPaper &&
      <p className="muted">{t('paperEvidenceMissing')}</p>}
  </>;
}

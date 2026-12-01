import { Button } from '@animate-ui/react/primitives/buttons/button';
import React, { useId, useRef, useState } from 'react';
import { BookOpenCheck, FileCode2, ScrollText } from 'lucide-react';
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
    <Button className="evidence-trigger" type="button" aria-haspopup="dialog" onClick={() => {
      onOpen?.();
      setOpen(true);
      dialog.current.showModal();
    }}><BookOpenCheck size={16} aria-hidden="true"/>{heading}</Button>
    {createPortal(<dialog className="evidence-dialog" ref={dialog} aria-labelledby={title} onClose={() => setOpen(false)}>
      {open && <>
        <header><h3 id={title}>{heading}</h3><Button type="button" autoFocus onClick={() => dialog.current.close()}>{t('close')}</Button></header>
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
      <li key={href + index} data-source={source.kind}>{source.kind === 'code' ? <FileCode2 aria-hidden="true" size={16}/> : <ScrollText aria-hidden="true" size={16}/>}<div><a href={href} target="_blank" rel="noreferrer">
        {source.kind === 'code' ? <>{source.file}<small>L{source.from}{source.to > source.from && '–L' + source.to} · {source.commit}</small></>
          : <>{source.title}<small>{source.version || source.versionId}{t('pageSuffix', { page: source.page })}</small></>}
      </a>{source.label && <span> · {source.label}</span>}{source.quote && <blockquote>{source.quote}</blockquote>}</div></li>)}</ul>}
    {missingCode && <p className="muted">{t('implementationMissing')}</p>}
    {missingPaper &&
      <p className="muted">{t('paperEvidenceMissing')}</p>}
  </>;
}

import { Button } from '@animate-ui/react/primitives/buttons/button';
import React, { useState } from 'react';
import { api } from './api.js';
import { useLocale } from './locale.jsx';
import { useAction } from './workbench-fields.jsx';

export function ZoteroNote({ paper, preferredVersion, disabled }) {
  const { t } = useLocale();
  const options = paper.versions.flatMap(version => (version.zoteroSources || []).map(source => ({ version, source })));
  const defaultIndex = options.findIndex(({ version, source }) => version.id === preferredVersion && source.serverId);
  const [selected, setSelected] = useState(Math.max(defaultIndex, 0));
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [run, busy] = useAction(setError);
  if (!options.length) return null;
  const { version, source } = options[selected] || options[0];
  const selection = { versionId: version.id, source };

  async function request(action, input) {
    try {
      return await api(`papers/${paper.id}/zotero-note/${action}`, { method: 'POST', json: input });
    } catch (failure) {
      const message = failure.code && t(failure.code);
      throw new Error(message && message !== failure.code ? message : failure.message);
    }
  }

  function reset() {
    setPreview(null);
    setMessage('');
    setError('');
  }

  return <section className="zotero-note">
    <Button type="button" aria-expanded={open} disabled={busy || (disabled && !open)} onClick={() => {
      reset();
      setOpen(!open);
    }}>{t('zoteroReturn')}</Button>
    {open && <>
      <div className="actions">
        <label>{t('zoteroReturnSource')}
          <select value={selected} disabled={busy || disabled} onChange={event => {
            setSelected(Number(event.target.value));
            reset();
          }}>
            {options.map(({ version, source }, index) => <option key={index} value={index}>
              {[version.arxivVersion || version.name, source.itemKey, source.attachmentKey].join(' · ')}
            </option>)}
          </select>
        </label>
        <Button type="button" disabled={busy || disabled} onClick={() => run(async () => {
          reset();
          setPreview(await request('preview', selection));
        })}>{t('zoteroReturnPreview')}</Button>
      </div>
      {preview && <div className="proposal">
        <h3>{t('zoteroReturnTarget')}</h3>
        <p>{preview.target.title} · <code>{preview.target.itemKey}</code>
          {preview.target.noteKey && <> · {t('zoteroReturnNoteKey', { key: preview.target.noteKey })}</>}
        </p>
        <p role="status">{t('zoteroReturn_' + preview.operation)}
          {preview.operation === 'moved' && preview.target.previousParent && <> · <code>{preview.target.previousParent}</code></>}
        </p>
        <p>{preview.pages.length ? t('zoteroReturnPages', { pages: preview.pages.join(', '), key: preview.target.attachmentKey })
          : t(preview.pdfMatches ? 'zoteroReturnNoPages' : 'zoteroReturnPdfChanged')}</p>
        <div className="zotero-note-comparison">
          <div><h4>{t('zoteroReturnProposed')}</h4>
            <NotePreview html={preview.html} allowPdf/>
          </div>
          {preview.existingHtml !== null && <div><h4>{t('zoteroReturnExisting')}</h4>
            <NotePreview html={preview.existingHtml}/>
          </div>}
        </div>
        <div className="actions">
          <Button type="button" className="primary" disabled={busy || disabled} onClick={() => run(async () => {
            if (preview.operation !== 'unchanged') setMessage('zoteroReturnAuthorizing');
            try {
              const result = await request('confirm', { ...selection, token: preview.token });
              if (result.status === 'review') {
                setPreview(result.preview);
                setMessage('zoteroReturnReviewAgain');
              } else {
                setPreview(null);
                setMessage(result.operation === 'unchanged' ? 'zoteroReturnNoChange' : 'zoteroReturnSaved');
              }
            } catch (failure) {
              setPreview(null);
              setMessage('');
              throw failure;
            }
          })}>{t(preview.operation === 'unchanged' ? 'zoteroReturnDone' : 'zoteroReturnConfirm')}</Button>
          <Button type="button" disabled={busy} onClick={reset}>{t('cancel')}</Button>
        </div>
      </div>}
      {message && <p role="status" className="muted">{t(message)}</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </>}
  </section>;
}

function NotePreview({ html, allowPdf = false }) {
  return <div className="zotero-note-content" onClick={event => {
    const link = event.target.closest('a');
    if (link && !(allowPdf && link.getAttribute('href')?.startsWith('zotero://open-pdf/'))) event.preventDefault();
  }} dangerouslySetInnerHTML={{ __html: html }}/>;
}

import { Button } from '@animate-ui/react/primitives/buttons/button';
import React, { useId, useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from './api.js';
import { useLocale } from './locale.jsx';
import { useAction } from './workbench-fields.jsx';

export function ZoteroImport({ disabled, onPaper }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(null);
  const [selection, setSelection] = useState(null);
  const [attachments, setAttachments] = useState(null);
  const [attachmentKey, setAttachmentKey] = useState('');
  const [error, setError] = useState('');
  const [run, busy] = useAction(setError);
  const searchId = useId();
  const attachmentId = useId();

  async function request(path, options) {
    try {
      return await api(path, options);
    } catch (error) {
      const message = error.code && t(error.code);
      throw new Error(message && message !== error.code ? message : error.message);
    }
  }

  function search(q, start = 0) {
    setPage(null);
    setSelection(null);
    setAttachments(null);
    setAttachmentKey('');
    return run(async () => {
      const result = await request('zotero/items?' + new URLSearchParams({ q, start }));
      setPage({ ...result, q });
    });
  }

  function chooseItem(key) {
    const item = page.items.find(entry => entry.key === key);
    setAttachments(null);
    setAttachmentKey('');
    setError('');
    if (!item) { setSelection(null); return; }
    const next = { itemKey: key, libraryId: item.libraryId, serverId: page.serverId };
    setSelection(next);
    const params = new URLSearchParams({ libraryId: next.libraryId, serverId: next.serverId || '' });
    return run(async () => setAttachments(await request(`zotero/items/${key}/attachments?${params}`)));
  }

  return <section className="zotero-import">
    <Button type="button" aria-expanded={open} disabled={disabled || busy} onClick={() => {
      setOpen(!open);
      if (!open) search(query);
    }}>{t('zoteroBrowse')}</Button>
    {open && <>
      <form onSubmit={event => {
        event.preventDefault();
        search(query.trim());
      }}>
        <label htmlFor={searchId}>{t('zoteroSearch')}</label>
        <div className="input-row">
          <input id={searchId} type="search" value={query} maxLength={255} onChange={event => setQuery(event.target.value)} disabled={busy || disabled}/>
          <Button disabled={busy || disabled}>{t('zoteroSearchAction')}</Button>
        </div>
      </form>
      {page && <>
        {page.items.length ? <label>{t('zoteroItem')}
          <select value={selection?.itemKey || ''} onChange={event => chooseItem(event.target.value)} disabled={busy || disabled}>
            <option value="">{t('zoteroChooseItem')}</option>
            {page.items.map(item => <option key={item.key} value={item.key}>
              {item.creator ? `${item.title} · ${item.creator}` : item.title}
            </option>)}
          </select>
        </label> : <p className="muted" role="status">{t('zoteroNoItems')}</p>}
        {(page.previousStart !== null || page.nextStart !== null) && <div className="actions">
          {page.previousStart !== null && <Button type="button" disabled={busy || disabled} onClick={() => search(page.q, page.previousStart)}>{t('zoteroPrevious')}</Button>}
          {page.nextStart !== null && <Button type="button" disabled={busy || disabled} onClick={() => search(page.q, page.nextStart)}>{t('zoteroNext')}</Button>}
        </div>}
      </>}
      {selection && !attachments && !busy && <Button type="button" disabled={disabled}
        onClick={() => chooseItem(selection.itemKey)}>{t('zoteroRetryAttachments')}</Button>}
      {attachments && (attachments.length ? <form onSubmit={event => {
        event.preventDefault();
        run(async () => {
          const result = await request('zotero/import', { method: 'POST', json: { ...selection, attachmentKey } });
          await onPaper(result.paper, result.versionId);
          setOpen(false);
        });
      }}>
        <label htmlFor={attachmentId}>{t('zoteroAttachment')}</label>
        <div className="input-row">
          <select id={attachmentId} required value={attachmentKey} onChange={event => { setAttachmentKey(event.target.value); setError(''); }} disabled={busy || disabled}>
            <option value="">{t('zoteroChooseAttachment')}</option>
            {attachments.map(item => <option key={item.key} value={item.key} disabled={!item.localFile}>
              {[item.title, item.filename !== item.title && item.filename, item.key, !item.localFile && t('zoteroLinkOnly')].filter(Boolean).join(' · ')}
            </option>)}
          </select>
          <Button className="primary" disabled={!attachmentKey || busy || disabled}><Plus size={15}/>{t('zoteroImport')}</Button>
        </div>
      </form> : <p className="muted" role="status">{t('zoteroNoAttachments')}</p>)}
      {busy && <p className="muted" role="status">{t('zoteroLoading')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>}
  </section>;
}

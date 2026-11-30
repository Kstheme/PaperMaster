import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { AppError } from './errors.js';
import { zoteroSelection } from './zotero.js';
import { zoteroNoteHtml, zoteroNotePreview } from './zotero-note-html.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const zoteroKeyChars = '23456789ABCDEFGHIJKLMNPQRSTUVWXYZ';
const newKey = () => Array.from({ length: 8 }, () => zoteroKeyChars[randomInt(zoteroKeyChars.length)]).join('');
const missingPdf = ['zotero_file_unavailable', 'zotero_file_too_large', 'zotero_selection_changed'];

function sameSource(a, b) {
  return a.serverId === b.serverId && a.libraryId === b.libraryId &&
    a.itemKey === b.itemKey && a.attachmentKey === b.attachmentKey;
}

const noteContents = html => html.trim().replace(/^<div data-schema-version="\d+">\s*([\s\S]*?)\s*<\/div>$/, '$1').trim();

export function zoteroNotes(library, zotero, readNote, serialized) {
  const secret = randomBytes(32);
  let confirming = false;

  async function inspect(paperId, input) {
    const paper = library.get('papers', paperId);
    const version = paper?.versions.find(item => item.id === input.versionId);
    const requested = zoteroSelection(input.source);
    const source = version?.zoteroSources?.find(item => sameSource(item, requested));
    if (!source) throw new AppError('请选择从 Zotero 导入的论文版本及对应条目。', 409, 'zotero_selection_changed');

    const id = JSON.stringify([paperId, source.serverId, source.libraryId, source.itemKey]);
    const link = library.get('zoteroNotes', id);
    const parent = await zotero.noteParent(source);
    const note = await readNote(library, paperId);
    if (!note.markdown.trim()) throw new AppError('请先保存主笔记内容。', 422, 'zotero_note_empty');

    const pdf = await zotero.readPdf(source).catch(error => {
      if (!missingPdf.includes(error.code)) throw error;
      return null;
    });
    const pdfMatches = Boolean(pdf && hash(pdf.bytes) === version.hash);
    const { html, pages } = zoteroNoteHtml(note.markdown, paper, version, pdfMatches ? source.attachmentKey : null);
    if (!html.trim()) throw new AppError('主笔记中没有可回传的内容。', 422, 'zotero_note_empty');
    const sentHash = hash(html);

    const pending = link?.pendingKey ? await zotero.readNote(source, link.pendingKey) : null;
    const previous = pending || (link?.key ? await zotero.readNote(source, link.key) : null);
    const noteKey = previous?.key || link?.key || null;
    let operation = 'create';
    if (noteKey) {
      if (!previous || previous.deleted) operation = 'deleted';
      else if (previous.parentItem !== source.itemKey) operation = 'moved';
      else {
        const unchanged = previous.key === link.key && hash(previous.html) === link.savedHash;
        const exact = noteContents(previous.html) === noteContents(html);
        if (exact || (unchanged && link.sentHash === sentHash)) operation = 'unchanged';
        else operation = unchanged ? 'update' : 'conflict';
      }
    }
    const target = { title: parent.title, itemKey: source.itemKey, attachmentKey: source.attachmentKey, noteKey,
      previousParent: previous?.parentItem ?? null };
    const preview = { target, operation, pdfMatches, pages, html,
      existingHtml: previous && ['conflict', 'moved', 'deleted'].includes(operation) ? zoteroNotePreview(previous.html) : null };
    const token = createHmac('sha256', secret).update(JSON.stringify([
      id, source, version.id, note.revision, target, operation, pdfMatches, sentHash, previous, link?.key,
    ])).digest('hex');
    return { id, source, preview: { ...preview, token }, previous, sentHash, link, pending, libraryVersion: parent.libraryVersion };
  }

  function finish(draft, saved) {
    library.put('zoteroNotes', { id: draft.id, key: saved.key,
      savedHash: hash(saved.html), sentHash: draft.sentHash });
    return { status: 'saved', noteKey: saved.key, operation: draft.preview.operation };
  }

  function stillConfirmed(draft, token) {
    return timingSafeEqual(Buffer.from(draft.preview.token, 'hex'), Buffer.from(token, 'hex'));
  }

  const review = draft => ({ status: 'review', preview: draft.preview });

  return {
    async preview(paperId, input) {
      return (await inspect(paperId, input)).preview;
    },
    async confirm(paperId, input) {
      if (typeof input.token !== 'string' || !/^[0-9a-f]{64}$/.test(input.token)) {
        throw new AppError('请先预览并确认 Zotero 目标与内容。', 400, 'zotero_preview_required');
      }
      if (confirming) throw new AppError('另一笔 Zotero 回传正在确认。', 409, 'zotero_write_busy');
      confirming = true;
      try {
        const first = await inspect(paperId, input);
        if (!stillConfirmed(first, input.token)) return review(first);
        let key;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (first.preview.operation !== 'unchanged') key = await zotero.authorizeNoteWrite(first.source.serverId);
          try {
            return await serialized(async () => {
              const draft = await inspect(paperId, input);
              if (!stillConfirmed(draft, input.token)) return review(draft);
              const { operation, html } = draft.preview;
              if (operation === 'unchanged') return finish(draft, draft.previous);
              const overwrite = operation === 'conflict' || operation === 'update';
              // Persist the client key before sending a create, so a lost response can't create duplicates.
              const noteKey = overwrite ? draft.previous.key : (draft.pending ? newKey() : draft.link?.pendingKey || newKey());
              if (!overwrite && noteKey !== draft.link?.pendingKey) {
                library.put('zoteroNotes', { ...draft.link, id: draft.id, pendingKey: noteKey });
              }
              const saved = await zotero.writeNote(draft.source, key, { key: noteKey, html,
                version: overwrite ? draft.previous.version : 0, libraryVersion: draft.libraryVersion });
              return finish(draft, saved ?? draft.previous);
            });
          } catch (error) {
            if (error.code === 'zotero_write_changed') return review(await inspect(paperId, input));
            if (error.code !== 'zotero_write_auth' || attempt !== 0) throw error;
            // The durable key may have been reserved by this confirmation before Zotero rejected the key.
            const refreshed = await inspect(paperId, input);
            if (!stillConfirmed(refreshed, input.token)) return review(refreshed);
          }
        }
      } finally {
        confirming = false;
      }
    },
  };
}
